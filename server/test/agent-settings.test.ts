import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseAgentSettingsDocument } from '../src/agent/agent-settings-file.js'
import {
  parseAgentGraphDocument,
  sanitizeAgentGraphNodes,
  validateAgentGraphDocument,
} from '../src/agent/agent-graph-file.js'
import { compileAgentPipelinePolicyFromSteps } from '../src/agent/agent-settings-compile.js'
import {
  resolveEffectiveAgentMode,
  resolveEffectiveAgentGraph,
  buildPolicyFromEffectiveSteps,
} from '../src/agent/agent-effective.js'
import {
  AGENT_GRAPH_SCHEMA_VERSION,
  emptyAgentGraphDocument,
} from '../src/agent/agent-settings-types.js'
import { AgentSettingsValidationError } from '../src/agent/agent-settings-error.js'
import {
  seedMinimalAgentGraph,
  seedSampleBranchTemplate,
} from '../src/agent/agent-graph.js'

function withToolOnPath(
  toolName: string,
  opts?: { required?: boolean; maxCalls?: number | 'unlimited' | null },
) {
  const seed = seedMinimalAgentGraph()
  return {
    steps: [
      { kind: 'start' as const },
      {
        kind: 'tool' as const,
        toolName,
        required: opts?.required ?? true,
        maxCalls: opts?.maxCalls ?? 1,
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ],
    edges: [
      { id: 'e1', source: 'start', target: `tool:${toolName}` },
      { id: 'e2', source: `tool:${toolName}`, target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ],
    positions: seed.positions,
  }
}

describe('agent-settings parse/validate', () => {
  it('accepts slim settings (mode only)', () => {
    const doc = parseAgentSettingsDocument({
      schemaVersion: 1,
      agentMode: 'on',
    })
    assert.equal(doc.agentMode, 'on')
  })

  it('ignores legacy steps keys on settings parse', () => {
    const doc = parseAgentSettingsDocument({
      schemaVersion: 1,
      agentMode: 'off',
      steps: [{ kind: 'prose' }],
      edges: [],
    })
    assert.equal(doc.agentMode, 'off')
    assert.equal('steps' in doc, false)
  })

  it('accepts minimal start→prose→end', () => {
    const seed = seedMinimalAgentGraph()
    validateAgentGraphDocument(seed.nodes, new Map(), seed.edges)
  })

  it('allows orphan tools not on the main path', () => {
    const seed = seedMinimalAgentGraph()
    const phase = new Map([
      ['lore_search', 'read' as const],
      ['trace_patch', 'write' as const],
    ])
    validateAgentGraphDocument(
      [
        ...seed.nodes,
        { kind: 'tool', toolName: 'lore_search', required: true },
        { kind: 'tool', toolName: 'trace_patch', required: true },
      ],
      phase,
      seed.edges,
    )
  })

  it('allows unknown tool as orphan but rejects unknown on main path', () => {
    const seed = seedMinimalAgentGraph()
    const phase = new Map([['lore_search', 'read' as const]])
    validateAgentGraphDocument(
      [...seed.nodes, { kind: 'tool', toolName: 'gone_plugin_tool' }],
      phase,
      seed.edges,
    )
    assert.throws(
      () =>
        validateAgentGraphDocument(
          [
            { kind: 'start' },
            { kind: 'tool', toolName: 'gone_plugin_tool' },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          phase,
          [
            { id: 'e1', source: 'start', target: 'tool:gone_plugin_tool' },
            { id: 'e2', source: 'tool:gone_plugin_tool', target: 'prose' },
            { id: 'e3', source: 'prose', target: 'end' },
          ],
        ),
      /unknown_tool:gone_plugin_tool/,
    )
  })

  it('accepts multi-out branch when prose can still reach end', () => {
    validateAgentGraphDocument(
      [
        { kind: 'start' },
        {
          kind: 'branch',
          id: 'br1',
          predicate: { type: 'prev_node_ok', ok: true },
        },
        { kind: 'tool', toolName: 'lore_search', required: true },
        { kind: 'prose' },
        { kind: 'end' },
      ],
      new Map([['lore_search', 'read' as const]]),
      [
        { id: 'e1', source: 'start', target: 'branch:br1' },
        {
          id: 'e2',
          source: 'branch:br1',
          target: 'tool:lore_search',
          sourceHandle: 'then',
        },
        {
          id: 'e3',
          source: 'branch:br1',
          target: 'prose',
          sourceHandle: 'else',
        },
        { id: 'e4', source: 'tool:lore_search', target: 'prose' },
        { id: 'e5', source: 'prose', target: 'end' },
      ],
    )
  })

  it('compiles branched graph for policy preview without walkMainPath throw', () => {
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'branch' as const,
        id: 'br1',
        predicate: { type: 'prev_node_ok' as const, ok: true },
      },
      {
        kind: 'tool' as const,
        toolName: 'lore_search',
        required: true,
        maxCalls: 1 as const,
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'branch:br1' },
      {
        id: 'e2',
        source: 'branch:br1',
        target: 'tool:lore_search',
        sourceHandle: 'then' as const,
      },
      {
        id: 'e3',
        source: 'branch:br1',
        target: 'prose',
        sourceHandle: 'else' as const,
      },
      { id: 'e4', source: 'tool:lore_search', target: 'prose' },
      { id: 'e5', source: 'prose', target: 'end' },
    ]
    const policy = compileAgentPipelinePolicyFromSteps(
      steps,
      [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      edges,
    )
    assert.equal(policy.stages.length, 1)
    assert.equal(policy.stages[0]?.id, 'graph')
    assert.match(policy.stages[0]?.instruction ?? '', /mutually exclusive/)
  })

  it('rejects reachable directed cycle', () => {
    assert.throws(
      () =>
        validateAgentGraphDocument(
          [
            { kind: 'start' },
            {
              kind: 'branch',
              id: 'br1',
              predicate: { type: 'prev_node_ok', ok: true },
            },
            { kind: 'tool', toolName: 'lore_search', required: true },
            { kind: 'tool', toolName: 'memory_search', required: true },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          new Map([
            ['lore_search', 'read' as const],
            ['memory_search', 'read' as const],
          ]),
          [
            { id: 'e1', source: 'start', target: 'branch:br1' },
            {
              id: 'e2',
              source: 'branch:br1',
              target: 'tool:lore_search',
              sourceHandle: 'then',
            },
            {
              id: 'e3',
              source: 'branch:br1',
              target: 'prose',
              sourceHandle: 'else',
            },
            {
              id: 'e4',
              source: 'tool:lore_search',
              target: 'tool:memory_search',
            },
            {
              id: 'e5',
              source: 'tool:memory_search',
              target: 'branch:br1',
            },
            { id: 'e6', source: 'prose', target: 'end' },
          ],
        ),
      /graph_cycle/,
    )
  })

  it('rejects reachable branch with zero outs', () => {
    assert.throws(
      () =>
        validateAgentGraphDocument(
          [
            { kind: 'start' },
            {
              kind: 'branch',
              id: 'outer',
              predicate: { type: 'prev_node_ok', ok: true },
            },
            {
              kind: 'branch',
              id: 'inner',
              predicate: { type: 'prev_node_ok', ok: false },
            },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          new Map(),
          [
            { id: 'e1', source: 'start', target: 'branch:outer' },
            {
              id: 'e2',
              source: 'branch:outer',
              target: 'branch:inner',
              sourceHandle: 'then',
            },
            {
              id: 'e3',
              source: 'branch:outer',
              target: 'prose',
              sourceHandle: 'else',
            },
            { id: 'e4', source: 'prose', target: 'end' },
          ],
        ),
      /branch_no_outs/,
    )
  })

  it('rejects branch dual outs without then/else handles', () => {
    assert.throws(
      () =>
        validateAgentGraphDocument(
          [
            { kind: 'start' },
            {
              kind: 'branch',
              id: 'br1',
              predicate: { type: 'prev_node_ok', ok: true },
            },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          new Map(),
          [
            { id: 'e1', source: 'start', target: 'branch:br1' },
            { id: 'e2', source: 'branch:br1', target: 'prose' },
            { id: 'e3', source: 'branch:br1', target: 'end' },
            { id: 'e4', source: 'prose', target: 'end' },
          ],
        ),
      /branch_handles_required/,
    )
  })

  it('rejects branch else that skips prose before end', () => {
    assert.throws(
      () =>
        validateAgentGraphDocument(
          [
            { kind: 'start' },
            {
              kind: 'branch',
              id: 'br1',
              predicate: { type: 'prev_node_ok', ok: true },
            },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          new Map(),
          [
            { id: 'e1', source: 'start', target: 'branch:br1' },
            {
              id: 'e2',
              source: 'branch:br1',
              target: 'prose',
              sourceHandle: 'then',
            },
            {
              id: 'e3',
              source: 'branch:br1',
              target: 'end',
              sourceHandle: 'else',
            },
          ],
        ),
      /prose_not_before_end/,
    )
  })

  it('rejects graph without start/end skeleton', () => {
    assert.throws(
      () =>
        validateAgentGraphDocument(
          [{ kind: 'prose' }],
          new Map(),
          [],
        ),
      /graph_skeleton_required/,
    )
  })

  it('compiles main path tool→prose and skips orphans', () => {
    const seed = seedMinimalAgentGraph()
    const policy = compileAgentPipelinePolicyFromSteps(
      [
        ...seed.nodes,
        { kind: 'tool', toolName: 'lore_search', required: true, maxCalls: 1 },
        {
          kind: 'tool',
          toolName: 'trace_patch',
          required: true,
          maxCalls: 'unlimited',
        },
      ],
      [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        {
          name: 'trace_patch',
          phase: 'write',
          maxCallsPerTurn: Number.POSITIVE_INFINITY,
        },
      ],
      [
        { id: 'e1', source: 'start', target: 'tool:lore_search' },
        { id: 'e2', source: 'tool:lore_search', target: 'prose' },
        { id: 'e3', source: 'prose', target: 'end' },
      ],
    )
    assert.deepEqual(
      policy.stages.map((s) => s.id),
      ['tool:lore_search', 'prose'],
    )
  })

  it('compiles node-on-path as graph preview (not linear walk dropping node)', () => {
    // start→node→tool→prose→end：须图游标执行 node，预览为单 stage
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'node' as const,
        id: 'nd1',
        type: 'fixture-plugin.exists',
        pluginId: 'fixture-plugin',
      },
      { kind: 'tool' as const, toolName: 'lore_search', required: true, maxCalls: 1 },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'node:nd1' },
      { id: 'e2', source: 'node:nd1', target: 'tool:lore_search' },
      { id: 'e3', source: 'tool:lore_search', target: 'prose' },
      { id: 'e4', source: 'prose', target: 'end' },
    ]
    const policy = compileAgentPipelinePolicyFromSteps(
      steps,
      [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      edges,
    )
    assert.deepEqual(
      policy.stages.map((s) => s.id),
      ['graph'],
    )
  })

  it('parses start/end and plugin node steps', () => {
    const seed = seedMinimalAgentGraph()
    const doc = parseAgentGraphDocument({
      schemaVersion: 1,
      root: {
        nodes: [
          ...seed.nodes,
          {
            kind: 'node',
            id: 'nd1',
            type: 'fixture-plugin.exists',
            pluginId: 'fixture-plugin',
            title: 'Exists?',
          },
        ],
        edges: seed.edges,
      },
    })
    assert.equal(doc.root.nodes.some((s) => s.kind === 'start'), true)
    assert.equal(doc.root.nodes.some((s) => s.kind === 'end'), true)
    assert.equal(doc.root.nodes.some((s) => s.kind === 'node'), true)
  })

  it('allows multiple plugin nodes of the same type as orphans', () => {
    const seed = seedMinimalAgentGraph()
    const doc = parseAgentGraphDocument(
      {
        schemaVersion: 1,
        root: {
          nodes: [
            ...seed.nodes,
            {
              kind: 'node',
              id: 'nd_a',
              type: 'fixture-plugin.exists',
              pluginId: 'fixture-plugin',
            },
            {
              kind: 'node',
              id: 'nd_b',
              type: 'fixture-plugin.exists',
              pluginId: 'fixture-plugin',
            },
          ],
          edges: seed.edges,
          positions: {
            ...seed.positions,
            'node:nd_a': { x: 10, y: 20 },
            'node:nd_b': { x: 40, y: 80 },
          },
        },
      },
      { phaseByTool: new Map() },
    )
    assert.equal(doc.root.nodes.filter((s) => s.kind === 'node').length, 2)
  })

  it('compiles write-before-prose on main path', () => {
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'tool' as const,
        toolName: 'trace_init',
        required: false,
        maxCalls: 1 as const,
      },
      { kind: 'prose' as const },
      {
        kind: 'tool' as const,
        toolName: 'trace_patch',
        required: true,
        maxCalls: 'unlimited' as const,
      },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'tool:trace_init' },
      { id: 'e2', source: 'tool:trace_init', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'tool:trace_patch' },
      { id: 'e4', source: 'tool:trace_patch', target: 'end' },
    ]
    const policy = compileAgentPipelinePolicyFromSteps(
      steps,
      [
        { name: 'trace_init', phase: 'write', maxCallsPerTurn: 1 },
        {
          name: 'trace_patch',
          phase: 'write',
          maxCallsPerTurn: Number.POSITIVE_INFINITY,
        },
      ],
      edges,
    )
    assert.equal(policy.stages[0]?.id, 'write:trace_init')
    assert.equal(policy.stages[0]?.advanceWhen, 'offer_exhausted')
    assert.match(policy.stages[0]!.instruction, /if applicable/i)
    assert.equal(policy.stages[1]?.id, 'prose')
    assert.equal(policy.stages[2]?.advanceWhen, 'required_writes_done')
  })

  it('parses templates + composite referencing sample', () => {
    const sample = seedSampleBranchTemplate()
    const doc = parseAgentGraphDocument({
      schemaVersion: 1,
      root: {
        nodes: [
          { kind: 'start' },
          { kind: 'composite', id: 'c1', templateId: sample.id },
          { kind: 'prose' },
          { kind: 'end' },
        ],
        edges: [
          { id: 'e1', source: 'start', target: 'composite:c1' },
          { id: 'e2', source: 'composite:c1', target: 'prose' },
          { id: 'e3', source: 'prose', target: 'end' },
        ],
      },
      templates: [sample],
    })
    assert.equal(doc.templates?.length, 1)
    assert.equal(doc.templates?.[0]?.id, sample.id)
    const comp = doc.root.nodes.find((s) => s.kind === 'composite')
    assert.ok(comp && comp.kind === 'composite')
    assert.equal(comp.templateId, sample.id)
  })

  it('rejects composite with unknown template', () => {
    assert.throws(
      () =>
        parseAgentGraphDocument({
          schemaVersion: 1,
          root: {
            nodes: [
              { kind: 'start' },
              { kind: 'composite', id: 'c1', templateId: 'nope' },
              { kind: 'prose' },
              { kind: 'end' },
            ],
            edges: [
              { id: 'e1', source: 'start', target: 'composite:c1' },
              { id: 'e2', source: 'composite:c1', target: 'prose' },
              { id: 'e3', source: 'prose', target: 'end' },
            ],
          },
          templates: [],
        }),
      /unknown_template/,
    )
  })

  it('lenient parse keeps invalid topology for editor storage', () => {
    const doc = parseAgentGraphDocument(
      {
        schemaVersion: 1,
        root: {
          nodes: [{ kind: 'start' }, { kind: 'end' }],
          edges: [],
        },
      },
      { validateSemantics: false },
    )
    assert.equal(doc.root.nodes.length, 2)
    assert.equal(doc.root.edges.length, 0)
  })

  it('rejects template with directed cycle', () => {
    assert.throws(
      () =>
        parseAgentGraphDocument({
          schemaVersion: 1,
          root: { nodes: [], edges: [] },
          templates: [
            {
              id: 'cyc',
              nodes: [
                { kind: 'start' },
                {
                  kind: 'branch',
                  id: 'br',
                  predicate: { type: 'prev_node_ok', ok: true },
                },
                { kind: 'end' },
              ],
              edges: [
                { id: 'a', source: 'start', target: 'branch:br' },
                {
                  id: 'b',
                  source: 'branch:br',
                  target: 'branch:br',
                  sourceHandle: 'then',
                },
                {
                  id: 'c',
                  source: 'branch:br',
                  target: 'end',
                  sourceHandle: 'else',
                },
              ],
            },
          ],
        }),
      /graph_cycle/,
    )
  })
})

describe('effective agent mode', () => {
  it('global off is master: session on cannot enable agent', () => {
    const r = resolveEffectiveAgentMode({ agentMode: 'on' }, 'off')
    assert.deepEqual(r, { mode: 'off', source: 'global' })
  })

  it('session off wins when global on', () => {
    const r = resolveEffectiveAgentMode({ agentMode: 'off' }, 'on')
    assert.deepEqual(r, { mode: 'off', source: 'session' })
  })

  it('session on wins when global on', () => {
    const r = resolveEffectiveAgentMode({ agentMode: 'on' }, 'on')
    assert.deepEqual(r, { mode: 'on', source: 'session' })
  })

  it('inherits global when no session field', () => {
    const r = resolveEffectiveAgentMode({}, 'on')
    assert.deepEqual(r, { mode: 'on', source: 'global' })
  })

  it('inherits global off when no session field', () => {
    const r = resolveEffectiveAgentMode({}, 'off')
    assert.deepEqual(r, { mode: 'off', source: 'global' })
  })

  it('empty steps compile to minimal seed (prose only)', () => {
    const policy = buildPolicyFromEffectiveSteps(
      [],
      [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
    )
    assert.deepEqual(
      policy.stages.map((s) => s.id),
      ['prose'],
    )
  })

  it('sanitize invalid legacy steps to empty', () => {
    const out = sanitizeAgentGraphNodes([{ kind: 'prose' }], new Map())
    assert.deepEqual(out, [])
  })

  it('null maxCalls compiles to tool default not infinity', () => {
    const g = withToolOnPath('lore_search', { maxCalls: null })
    const policy = compileAgentPipelinePolicyFromSteps(
      g.steps,
      [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      g.edges,
    )
    assert.equal(policy.stages[0]?.offer[0]?.maxCalls, 1)
  })
})

describe('effective agent graph (session overlay)', () => {
  it('inherits global when no session field', () => {
    const seed = seedMinimalAgentGraph()
    const global = {
      schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
      root: { nodes: seed.nodes, edges: seed.edges },
    }
    const r = resolveEffectiveAgentGraph({}, global)
    assert.equal(r.source, 'global')
    assert.equal(r.graph.root.nodes.length, 3)
  })

  it('uses session override when present', () => {
    const seed = seedMinimalAgentGraph()
    const global = emptyAgentGraphDocument()
    const session = {
      agentGraph: {
        root: { nodes: seed.nodes, edges: seed.edges },
      },
    }
    const r = resolveEffectiveAgentGraph(session, global)
    assert.equal(r.source, 'session')
    assert.equal(r.graph.root.nodes.some((s) => s.kind === 'prose'), true)
  })

  it('null agentGraph key value falls back to global', () => {
    const seed = seedMinimalAgentGraph()
    const global = {
      schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
      root: { nodes: seed.nodes, edges: seed.edges },
    }
    const r = resolveEffectiveAgentGraph({ agentGraph: null }, global)
    assert.equal(r.source, 'global')
  })

  it('invalid session graph throws (no silent global fallback)', () => {
    const global = emptyAgentGraphDocument()
    assert.throws(
      () =>
        resolveEffectiveAgentGraph(
          {
            agentGraph: {
              root: { nodes: [{ kind: 'prose' }], edges: [] },
            },
          },
          global,
        ),
      AgentSettingsValidationError,
    )
  })

  it('empty session root throws (not a valid override)', () => {
    const seed = seedMinimalAgentGraph()
    const global = {
      schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
      root: { nodes: seed.nodes, edges: seed.edges },
    }
    assert.throws(
      () =>
        resolveEffectiveAgentGraph(
          { agentGraph: { root: { nodes: [], edges: [] } } },
          global,
        ),
      /session_agent_graph_empty/,
    )
  })
})
