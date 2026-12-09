import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createAgentGraphRuntime } from '../src/agent/agent-graph-runtime.js'
import {
  needsAgentGraphRuntime,
  needsAgentNodeDispatch,
  seedSampleBranchTemplate,
  validateAgentGraph,
  validateAgentGraphTemplate,
  validateCompositesAgainstTemplates,
} from '../src/agent/agent-graph.js'
import type { AgentGraphTemplate } from '../src/agent/agent-settings-types.js'
import { runAgentLoop } from '../src/agent/agent-loop.js'
import type { AgentToolDefinition, AssistantModelTurn } from '../src/agent/types.js'

const loreDef: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'lore_search',
    description: 'lore',
    parameters: { type: 'object', properties: {} },
  },
}

const patchDef: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'trace_patch',
    description: 'patch',
    parameters: { type: 'object', properties: {} },
  },
}

const initDef: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'trace_init',
    description: 'init',
    parameters: { type: 'object', properties: {} },
  },
}

describe('agent graph runtime G5', () => {
  it('needsAgentGraphRuntime when reachable node/branch', () => {
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'node' as const,
        id: 'ex',
        type: 'fixture-plugin.exists',
        pluginId: 'fixture-plugin',
      },
      {
        kind: 'branch' as const,
        id: 'br',
        predicate: { type: 'prev_node_ok' as const, ok: true },
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'node:ex' },
      { id: 'e2', source: 'node:ex', target: 'branch:br' },
      {
        id: 'e3',
        source: 'branch:br',
        target: 'prose',
        sourceHandle: 'then',
      },
      {
        id: 'e4',
        source: 'branch:br',
        target: 'prose',
        sourceHandle: 'else',
      },
      { id: 'e5', source: 'prose', target: 'end' },
    ]
    validateAgentGraph(steps, edges, new Map())
    assert.equal(needsAgentGraphRuntime(steps, edges), true)
  })

  it('settles node then branches then/else by outputs.ok', async () => {
    let nodeOk = true
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'node' as const,
        id: 'ex',
        type: 'fixture-plugin.exists',
        pluginId: 'fixture-plugin',
      },
      {
        kind: 'branch' as const,
        id: 'br',
        predicate: { type: 'prev_node_ok' as const, ok: true },
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_patch',
        required: true,
        maxCalls: 1 as const,
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_init',
        required: true,
        maxCalls: 1 as const,
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'node:ex' },
      { id: 'e2', source: 'node:ex', target: 'branch:br' },
      {
        id: 'e3',
        source: 'branch:br',
        target: 'tool:trace_patch',
        sourceHandle: 'then',
      },
      {
        id: 'e4',
        source: 'branch:br',
        target: 'tool:trace_init',
        sourceHandle: 'else',
      },
      { id: 'e5', source: 'tool:trace_patch', target: 'prose' },
      { id: 'e6', source: 'tool:trace_init', target: 'prose' },
      { id: 'e7', source: 'prose', target: 'end' },
    ]

    const mk = () =>
      createAgentGraphRuntime({
        steps,
        edges,
        toolDefinitions: [patchDef, initDef],
        toolMeta: [
          {
            name: 'trace_patch',
            phase: 'write',
            maxCallsPerTurn: 1,
          },
          {
            name: 'trace_init',
            phase: 'write',
            maxCallsPerTurn: 1,
          },
        ],
        runNode: async () => ({
          ok: true as const,
          outputs: { ok: nodeOk },
        }),
      })

    nodeOk = true
    const rtThen = mk()
    await rtThen.settlePending()
    assert.deepEqual(
      rtThen.offerToolDefinitions()?.map((d) => d.function.name),
      ['trace_patch'],
    )

    nodeOk = false
    const rtElse = mk()
    await rtElse.settlePending()
    assert.deepEqual(
      rtElse.offerToolDefinitions()?.map((d) => d.function.name),
      ['trace_init'],
    )
  })

  it('after prose settle reports pending write for loop continue', async () => {
    const steps = [
      { kind: 'start' as const },
      { kind: 'prose' as const },
      {
        kind: 'node' as const,
        id: 'ex2',
        type: 'fixture-plugin.exists',
        pluginId: 'fixture-plugin',
      },
      {
        kind: 'branch' as const,
        id: 'br2',
        predicate: { type: 'prev_node_ok' as const, ok: true },
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_patch',
        required: false,
        maxCalls: 'unlimited' as const,
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_init',
        required: false,
        maxCalls: 1 as const,
      },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'prose' },
      { id: 'e2', source: 'prose', target: 'node:ex2' },
      { id: 'e3', source: 'node:ex2', target: 'branch:br2' },
      {
        id: 'e4',
        source: 'branch:br2',
        target: 'tool:trace_patch',
        sourceHandle: 'then',
      },
      {
        id: 'e5',
        source: 'branch:br2',
        target: 'tool:trace_init',
        sourceHandle: 'else',
      },
      { id: 'e6', source: 'tool:trace_patch', target: 'end' },
      { id: 'e7', source: 'tool:trace_init', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [patchDef, initDef],
      toolMeta: [
        {
          name: 'trace_patch',
          phase: 'write',
          maxCallsPerTurn: Number.POSITIVE_INFINITY,
        },
        { name: 'trace_init', phase: 'write', maxCallsPerTurn: 1 },
      ],
      runNode: async () => ({
        ok: true as const,
        outputs: { ok: true },
      }),
    })
    await rt.settlePending()
    assert.equal(rt.currentStage().kind, 'prose')
    assert.deepEqual(rt.missingPostProseRequired(), [])
    rt.onProseCommitted()
    await rt.settlePending()
    assert.deepEqual(rt.missingPostProseRequired(), ['trace_patch'])
    assert.deepEqual(
      rt.offerToolDefinitions()?.map((d) => d.function.name),
      ['trace_patch'],
    )
    rt.onToolSuccess('trace_patch')
    await rt.settlePending()
    assert.deepEqual(rt.missingPostProseRequired(), [])
    assert.equal(rt.currentStage().id, 'end')
  })

  it('advances tool → prose after success', async () => {
    const steps = [
      { kind: 'start' as const },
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
      { id: 'e1', source: 'start', target: 'tool:lore_search' },
      { id: 'e2', source: 'tool:lore_search', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      runNode: async () => ({ ok: false, code: 'unused' }),
    })
    await rt.settlePending()
    assert.equal(rt.currentStage().kind, 'tool')
    assert.equal(rt.assertCallAllowed('lore_search').ok, true)
    rt.onToolSuccess('lore_search')
    await rt.settlePending()
    assert.equal(rt.currentStage().kind, 'prose')
    rt.onProseCommitted()
    await rt.settlePending()
    assert.equal(rt.currentStage().id, 'end')
  })

  it('runNode dispatch failure sets settleFault and does not advance', async () => {
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'node' as const,
        id: 'ex',
        type: 'fixture-plugin.exists',
        pluginId: 'fixture-plugin',
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'node:ex' },
      { id: 'e2', source: 'node:ex', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [],
      toolMeta: [],
      runNode: async () => ({
        ok: false as const,
        code: 'node_not_supported',
      }),
    })
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'graph_settle_stuck')
    assert.notEqual(rt.currentStage().id, 'prose')
    assert.notEqual(rt.currentStage().id, 'end')
  })

  it('needsAgentNodeDispatch only when reachable kind:node', () => {
    const branchOnly = [
      { kind: 'start' as const },
      {
        kind: 'branch' as const,
        id: 'br',
        predicate: { type: 'prev_tool_ok' as const, ok: true },
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'branch:br' },
      {
        id: 'e2',
        source: 'branch:br',
        target: 'prose',
        sourceHandle: 'then',
      },
      {
        id: 'e3',
        source: 'branch:br',
        target: 'prose',
        sourceHandle: 'else',
      },
      { id: 'e4', source: 'prose', target: 'end' },
    ]
    assert.equal(needsAgentGraphRuntime(branchOnly, edges), true)
    assert.equal(needsAgentNodeDispatch(branchOnly, edges), false)
  })

  it('loop+graph: empty stop on required tool nudges instead of final', async () => {
    const steps = [
      { kind: 'start' as const },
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
      { id: 'e1', source: 'start', target: 'tool:lore_search' },
      { id: 'e2', source: 'tool:lore_search', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      runNode: async () => ({ ok: false, code: 'unused' }),
    })
    let modelCalls = 0
    const result = await runAgentLoop({
      messages: [{ role: 'user', content: 'hi' }],
      maxSteps: 4,
      settlePending: () => rt.settlePending(),
      pipelineFault: () => rt.settleFault?.() ?? null,
      missingStageRequired: () => rt.missingRequired(),
      isPipelineComplete: () =>
        rt.currentStage().id === 'end' && !rt.settleFault?.(),
      resolveTools: () => rt.offerToolDefinitions(),
      resolveToolChoice: () => rt.toolChoice(),
      requiredWriteToolNames: () => rt.missingPostProseRequired(),
      prepareStepMessages: ({ messages }) => {
        const instruction = rt.consumeStageEnterInstruction()
        if (instruction) messages.push({ role: 'user', content: instruction })
      },
      executeTool: async (name) => {
        const gate = rt.assertCallAllowed(name)
        if (!gate.ok) {
          return { ok: false as const, code: gate.code, detail: gate.detail }
        }
        rt.onToolSuccess(name)
        await rt.settlePending()
        return { ok: true as const, content: '{}' }
      },
      complete: async (): Promise<AssistantModelTurn> => {
        modelCalls += 1
        if (modelCalls === 1) {
          return { content: '', toolCalls: [], finishReason: 'stop' }
        }
        if (modelCalls === 2) {
          return {
            content: '',
            toolCalls: [
              {
                id: 'c1',
                type: 'function',
                function: { name: 'lore_search', arguments: '{}' },
              },
            ],
            finishReason: 'tool_calls',
          }
        }
        if (rt.currentStage().kind === 'prose') {
          const turn = {
            content: 'ok',
            toolCalls: [] as AssistantModelTurn['toolCalls'],
            finishReason: 'stop' as const,
          }
          rt.onProseCommitted()
          await rt.settlePending()
          return turn
        }
        throw new Error(`unexpected model call #${modelCalls}`)
      },
    })
    assert.equal(result.ok, true)
    assert.ok(modelCalls >= 3)
    assert.equal(rt.successfulCallCount('lore_search'), 1)
    assert.equal(rt.currentStage().id, 'end')
  })

  it('loop+graph: prose then patch then end without extra model turn', async () => {
    const steps = [
      { kind: 'start' as const },
      { kind: 'prose' as const },
      {
        kind: 'node' as const,
        id: 'ex2',
        type: 'fixture-plugin.exists',
        pluginId: 'fixture-plugin',
      },
      {
        kind: 'branch' as const,
        id: 'br2',
        predicate: { type: 'prev_node_ok' as const, ok: true },
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_patch',
        required: false,
        maxCalls: 'unlimited' as const,
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_init',
        required: false,
        maxCalls: 1 as const,
      },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'prose' },
      { id: 'e2', source: 'prose', target: 'node:ex2' },
      { id: 'e3', source: 'node:ex2', target: 'branch:br2' },
      {
        id: 'e4',
        source: 'branch:br2',
        target: 'tool:trace_patch',
        sourceHandle: 'then',
      },
      {
        id: 'e5',
        source: 'branch:br2',
        target: 'tool:trace_init',
        sourceHandle: 'else',
      },
      { id: 'e6', source: 'tool:trace_patch', target: 'end' },
      { id: 'e7', source: 'tool:trace_init', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [patchDef, initDef],
      toolMeta: [
        {
          name: 'trace_patch',
          phase: 'write',
          maxCallsPerTurn: Number.POSITIVE_INFINITY,
        },
        { name: 'trace_init', phase: 'write', maxCallsPerTurn: 1 },
      ],
      runNode: async () => ({
        ok: true as const,
        outputs: { ok: true },
      }),
    })
    let modelCalls = 0
    const result = await runAgentLoop({
      messages: [{ role: 'user', content: 'hi' }],
      settlePending: () => rt.settlePending(),
      pipelineFault: () => rt.settleFault?.() ?? null,
      isPipelineComplete: () =>
        rt.currentStage().id === 'end' && !rt.settleFault?.(),
      resolveTools: () => rt.offerToolDefinitions(),
      resolveToolChoice: () => rt.toolChoice(),
      requiredWriteToolNames: () => rt.missingPostProseRequired(),
      prepareStepMessages: ({ messages }) => {
        const instruction = rt.consumeStageEnterInstruction()
        if (instruction) messages.push({ role: 'user', content: instruction })
      },
      executeTool: async (name) => {
        const gate = rt.assertCallAllowed(name)
        if (!gate.ok) {
          return { ok: false as const, code: gate.code, detail: gate.detail }
        }
        rt.onToolSuccess(name)
        await rt.settlePending()
        return { ok: true as const, content: '{"ok":true}' }
      },
      complete: async (): Promise<AssistantModelTurn> => {
        modelCalls += 1
        if (modelCalls === 1) {
          const turn = {
            content: 'story',
            toolCalls: [] as AssistantModelTurn['toolCalls'],
            finishReason: 'stop' as const,
          }
          // 对齐 chat-agent-run：prose 阶段在 complete 内提交并 settle
          if (turn.content.trim() && rt.currentStage().kind === 'prose') {
            rt.onProseCommitted()
            await rt.settlePending()
          }
          return turn
        }
        if (modelCalls === 2) {
          return {
            content: '',
            toolCalls: [
              {
                id: 'c1',
                type: 'function',
                function: { name: 'trace_patch', arguments: '{}' },
              },
            ],
            finishReason: 'tool_calls',
          }
        }
        throw new Error(`unexpected model call #${modelCalls}`)
      },
      onProgress: (ev) => {
        if (ev.type === 'prose_committed') rt.onProseCommitted()
      },
    })
    assert.equal(result.ok, true)
    assert.equal(result.content, 'story')
    assert.equal(modelCalls, 2)
    assert.equal(rt.currentStage().id, 'end')
    assert.equal(rt.successfulCallCount('trace_patch'), 1)
    assert.equal(rt.successfulCallCount('trace_init'), 0)
  })
})

describe('agent graph runtime G6 fork/join', () => {
  const knowledgeDef: AgentToolDefinition = {
    type: 'function',
    function: {
      name: 'knowledge_search',
      description: 'knowledge',
      parameters: { type: 'object', properties: {} },
    },
  }
  const memoryDef: AgentToolDefinition = {
    type: 'function',
    function: {
      name: 'memory_search',
      description: 'memory',
      parameters: { type: 'object', properties: {} },
    },
  }

  const forkJoinSteps = [
    { kind: 'start' as const },
    { kind: 'fork' as const, id: 'f1', maxStepsPerArm: 3 },
    {
      kind: 'tool' as const,
      toolName: 'lore_search',
      required: true,
      maxCalls: 1 as const,
    },
    {
      kind: 'tool' as const,
      toolName: 'knowledge_search',
      required: true,
      maxCalls: 1 as const,
    },
    {
      kind: 'tool' as const,
      toolName: 'memory_search',
      required: true,
      maxCalls: 1 as const,
    },
    { kind: 'join' as const, id: 'j1', wait: 'all' as const },
    { kind: 'prose' as const },
    { kind: 'end' as const },
  ]
  const forkJoinEdges = [
    { id: 'e0', source: 'start', target: 'fork:f1' },
    { id: 'e1', source: 'fork:f1', target: 'tool:lore_search' },
    { id: 'e2', source: 'fork:f1', target: 'tool:knowledge_search' },
    { id: 'e3', source: 'fork:f1', target: 'tool:memory_search' },
    { id: 'e4', source: 'tool:lore_search', target: 'join:j1' },
    { id: 'e5', source: 'tool:knowledge_search', target: 'join:j1' },
    { id: 'e6', source: 'tool:memory_search', target: 'join:j1' },
    { id: 'e7', source: 'join:j1', target: 'prose' },
    { id: 'e8', source: 'prose', target: 'end' },
  ]

  it('validateAgentGraph accepts fork→three tools→join', () => {
    validateAgentGraph(
      forkJoinSteps,
      forkJoinEdges,
      new Map([
        ['lore_search', 'read'],
        ['knowledge_search', 'read'],
        ['memory_search', 'read'],
      ]),
    )
    assert.equal(needsAgentGraphRuntime(forkJoinSteps, forkJoinEdges), true)
  })

  it('rejects fork with empty arm', () => {
    assert.throws(
      () =>
        validateAgentGraph(
          [
            { kind: 'start' },
            { kind: 'fork', id: 'f' },
            { kind: 'tool', toolName: 'lore_search' },
            { kind: 'join', id: 'j' },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          [
            { id: 'a', source: 'start', target: 'fork:f' },
            { id: 'b', source: 'fork:f', target: 'tool:lore_search' },
            { id: 'c', source: 'fork:f', target: 'join:j' },
            { id: 'd', source: 'tool:lore_search', target: 'join:j' },
            { id: 'e', source: 'join:j', target: 'prose' },
            { id: 'f', source: 'prose', target: 'end' },
          ],
          new Map([['lore_search', 'read']]),
        ),
      /fork_arm_empty/,
    )
  })

  it('rejects write tools inside fork arms', () => {
    assert.throws(
      () =>
        validateAgentGraph(
          [
            { kind: 'start' },
            { kind: 'fork', id: 'f' },
            { kind: 'tool', toolName: 'lore_search' },
            { kind: 'tool', toolName: 'trace_patch' },
            { kind: 'join', id: 'j' },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          [
            { id: 'a', source: 'start', target: 'fork:f' },
            { id: 'b', source: 'fork:f', target: 'tool:lore_search' },
            { id: 'c', source: 'fork:f', target: 'tool:trace_patch' },
            { id: 'd', source: 'tool:lore_search', target: 'join:j' },
            { id: 'e', source: 'tool:trace_patch', target: 'join:j' },
            { id: 'f', source: 'join:j', target: 'prose' },
            { id: 'g', source: 'prose', target: 'end' },
          ],
          new Map([
            ['lore_search', 'read'],
            ['trace_patch', 'write'],
          ]),
        ),
      /fork_arm_write_forbidden/,
    )
  })

  it('settles fork with parallel sub-agent loops then prose', async () => {
    const armToolCalls = new Map<string, number>()
    let rt!: ReturnType<typeof createAgentGraphRuntime>
    rt = createAgentGraphRuntime({
      steps: forkJoinSteps,
      edges: forkJoinEdges,
      toolDefinitions: [loreDef, knowledgeDef, memoryDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      parentMaxSteps: 16,
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
      runParallelArms: async (spec) => {
        const { runSubAgentArmsParallel } = await import(
          '../src/agent/agent-subagent-run.js'
        )
        return runSubAgentArmsParallel({
          arms: spec.arms,
          maxStepsPerArm: spec.maxStepsPerArm,
          parentStepsRemaining: rt.parentStepsRemaining(),
          toolDefinitions: [loreDef, knowledgeDef, memoryDef],
          toolMeta: [
            { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
            { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
            { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
          ],
          baseMessages: [{ role: 'user', content: 'query' }],
          runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
          executeTool: async (name) => {
            armToolCalls.set(name, (armToolCalls.get(name) ?? 0) + 1)
            return {
              ok: true as const,
              content: JSON.stringify({ hits: [name] }),
            }
          },
          complete: async ({ tools }): Promise<AssistantModelTurn> => {
            const offered = tools?.[0]?.function.name
            if (!offered) {
              return { content: '', toolCalls: [], finishReason: 'stop' }
            }
            return {
              content: '',
              toolCalls: [
                {
                  id: `c-${offered}`,
                  type: 'function',
                  function: { name: offered, arguments: '{}' },
                },
              ],
              finishReason: 'tool_calls',
            }
          },
        })
      },
    })

    await rt.settlePending()
    assert.equal(rt.settleFault?.(), null)
    assert.equal(rt.currentStage().id, 'prose')
    const drained = rt.drainForkJoinResults()
    assert.ok(drained)
    assert.equal(drained!.length, 3)
    assert.ok(drained!.every((r) => r.ok))
    assert.equal(armToolCalls.get('lore_search'), 1)
    assert.equal(armToolCalls.get('knowledge_search'), 1)
    assert.equal(armToolCalls.get('memory_search'), 1)
    // 审计：每臂须带完整 tool 轨迹（args/result），供 Agent 审计面板
    for (const r of drained!) {
      assert.ok(r.auditSteps.length >= 1, `arm ${r.armId} missing auditSteps`)
      const tools = r.auditSteps.flatMap((s) => s.tools ?? [])
      assert.ok(tools.some((t) => t.ok === true && t.name))
      assert.ok(tools.every((t) => typeof t.arguments === 'string'))
      assert.equal(r.auditSteps.every((s) => s.armId === r.armId), true)
    }

    let modelCalls = 0
    const result = await runAgentLoop({
      messages: [{ role: 'user', content: 'hi' }],
      settlePending: () => rt.settlePending(),
      pipelineFault: () => rt.settleFault?.() ?? null,
      isPipelineComplete: () =>
        rt.currentStage().id === 'end' && !rt.settleFault?.(),
      resolveTools: () => rt.offerToolDefinitions(),
      resolveToolChoice: () => rt.toolChoice(),
      prepareStepMessages: ({ messages }) => {
        const instruction = rt.consumeStageEnterInstruction()
        if (instruction) messages.push({ role: 'user', content: instruction })
      },
      complete: async (): Promise<AssistantModelTurn> => {
        modelCalls += 1
        const turn = {
          content: 'merged reply',
          toolCalls: [] as AssistantModelTurn['toolCalls'],
          finishReason: 'stop' as const,
        }
        if (turn.content.trim() && rt.currentStage().kind === 'prose') {
          rt.onProseCommitted()
          await rt.settlePending()
        }
        return turn
      },
      onProgress: (ev) => {
        if (ev.type === 'prose_committed') rt.onProseCommitted()
      },
    })
    assert.equal(result.ok, true)
    assert.equal(result.content, 'merged reply')
    assert.equal(modelCalls, 1)
    assert.equal(rt.currentStage().id, 'end')
  })

  it('fail-fast: one arm failure aborts settle', async () => {
    const rt = createAgentGraphRuntime({
      steps: forkJoinSteps,
      edges: forkJoinEdges,
      toolDefinitions: [loreDef, knowledgeDef, memoryDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      parentMaxSteps: 16,
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
      runParallelArms: async () => ({
        ok: false as const,
        code: 'fork_arm_failed',
        detail: 'arm knowledge failed',
        results: [
          {
            armId: 'arm-ok',
            ok: true,
            content: '',
            stepsUsed: 1,
            toolSummaries: [
              { name: 'lore_search', ok: true, contentPreview: '{}' },
            ],
            auditSteps: [
              {
                stepIndex: 0,
                finishReason: 'tool_calls' as const,
                toolNames: ['lore_search'],
                contentChars: 0,
                armId: 'arm-ok',
                tools: [
                  {
                    name: 'lore_search',
                    arguments: '{}',
                    result: '{}',
                    ok: true,
                  },
                ],
              },
            ],
          },
          {
            armId: 'arm-fail',
            ok: false,
            content: '',
            stepsUsed: 1,
            errorCode: 'tool_error',
            toolSummaries: [],
            auditSteps: [],
          },
        ],
        stepsUsedTotal: 2,
      }),
    })
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'fork_arm_failed')
    // 失败仍可 drain 已完成臂的审计轨迹
    const drained = rt.drainForkJoinResults()
    assert.ok(drained)
    assert.equal(drained!.length, 2)
    assert.ok(drained!.some((r) => r.auditSteps.some((s) => s.tools?.length)))
  })

  it('quota: insufficient parent steps → fork_quota_exhausted', async () => {
    const rt = createAgentGraphRuntime({
      steps: forkJoinSteps,
      edges: forkJoinEdges,
      toolDefinitions: [loreDef, knowledgeDef, memoryDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      parentMaxSteps: 2,
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
      runParallelArms: async () => {
        throw new Error('should not run arms')
      },
    })
    // remaining 2 < 3 arms
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'fork_quota_exhausted')
  })

  it('does not re-run fork after latched fault', async () => {
    let armRuns = 0
    const rt = createAgentGraphRuntime({
      steps: forkJoinSteps,
      edges: forkJoinEdges,
      toolDefinitions: [loreDef, knowledgeDef, memoryDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      parentMaxSteps: 16,
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
      runParallelArms: async () => {
        armRuns += 1
        return {
          ok: false as const,
          code: 'fork_arm_failed',
          detail: 'boom',
          results: [],
        }
      },
    })
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'fork_arm_failed')
    assert.equal(armRuns, 1)
    await rt.settlePending()
    await rt.settlePending()
    assert.equal(armRuns, 1)
    assert.equal(rt.settleFault?.(), 'fork_arm_failed')
  })

  it('rejects join fed only by branch arms', () => {
    assert.throws(
      () =>
        validateAgentGraph(
          [
            { kind: 'start' },
            {
              kind: 'branch',
              id: 'br',
              predicate: { type: 'prev_tool_ok', ok: true },
            },
            { kind: 'tool', toolName: 'lore_search' },
            { kind: 'tool', toolName: 'knowledge_search' },
            { kind: 'join', id: 'j' },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          [
            { id: 'a', source: 'start', target: 'branch:br' },
            {
              id: 'b',
              source: 'branch:br',
              target: 'tool:lore_search',
              sourceHandle: 'then',
            },
            {
              id: 'c',
              source: 'branch:br',
              target: 'tool:knowledge_search',
              sourceHandle: 'else',
            },
            { id: 'd', source: 'tool:lore_search', target: 'join:j' },
            { id: 'e', source: 'tool:knowledge_search', target: 'join:j' },
            { id: 'f', source: 'join:j', target: 'prose' },
            { id: 'g', source: 'prose', target: 'end' },
          ],
          new Map([
            ['lore_search', 'read'],
            ['knowledge_search', 'read'],
          ]),
        ),
      /join_without_fork/,
    )
  })

  it('validate: fork arm may nest branch (then tool / else → join)', () => {
    validateAgentGraph(
      [
        { kind: 'start' },
        { kind: 'fork', id: 'f' },
        { kind: 'tool', toolName: 'lore_search', required: true, maxCalls: 1 },
        {
          kind: 'node',
          id: 'ex',
          type: 'fixture.exists',
          pluginId: 'fixture-plugin-a',
        },
        {
          kind: 'branch',
          id: 'br',
          predicate: { type: 'prev_node_ok', ok: true },
        },
        {
          kind: 'tool',
          toolName: 'knowledge_search',
          required: false,
          maxCalls: 1,
        },
        { kind: 'join', id: 'j', wait: 'all' },
        { kind: 'prose' },
        { kind: 'end' },
      ],
      [
        { id: 'e0', source: 'start', target: 'fork:f' },
        { id: 'e1', source: 'fork:f', target: 'tool:lore_search' },
        { id: 'e2', source: 'fork:f', target: 'node:ex' },
        { id: 'e3', source: 'tool:lore_search', target: 'join:j' },
        { id: 'e4', source: 'node:ex', target: 'branch:br' },
        {
          id: 'e5',
          source: 'branch:br',
          target: 'tool:knowledge_search',
          sourceHandle: 'then',
        },
        {
          id: 'e6',
          source: 'branch:br',
          target: 'join:j',
          sourceHandle: 'else',
        },
        { id: 'e7', source: 'tool:knowledge_search', target: 'join:j' },
        { id: 'e8', source: 'join:j', target: 'prose' },
        { id: 'e9', source: 'prose', target: 'end' },
      ],
      new Map([
        ['lore_search', 'read'],
        ['knowledge_search', 'read'],
      ]),
    )
  })

  it('rejects fork arm that escapes to end instead of join', () => {
    assert.throws(
      () =>
        validateAgentGraph(
          [
            { kind: 'start' },
            { kind: 'fork', id: 'f' },
            { kind: 'tool', toolName: 'lore_search' },
            { kind: 'tool', toolName: 'knowledge_search' },
            { kind: 'join', id: 'j' },
            { kind: 'prose' },
            { kind: 'end' },
          ],
          [
            { id: 'a', source: 'start', target: 'fork:f' },
            { id: 'b', source: 'fork:f', target: 'tool:lore_search' },
            { id: 'c', source: 'fork:f', target: 'tool:knowledge_search' },
            { id: 'd', source: 'tool:lore_search', target: 'join:j' },
            { id: 'e', source: 'tool:knowledge_search', target: 'end' },
            { id: 'f', source: 'join:j', target: 'prose' },
            { id: 'g', source: 'prose', target: 'end' },
          ],
          new Map([
            ['lore_search', 'read'],
            ['knowledge_search', 'read'],
          ]),
        ),
      /fork_arm_invalid|fork_arms_join_mismatch|join_too_few_ins/,
    )
  })

  it('validate: fork arm may nest inner fork/join then outer join', () => {
    validateAgentGraph(
      [
        { kind: 'start' },
        { kind: 'fork', id: 'fo' },
        { kind: 'tool', toolName: 'lore_search', required: true, maxCalls: 1 },
        { kind: 'fork', id: 'fi' },
        {
          kind: 'tool',
          toolName: 'knowledge_search',
          required: true,
          maxCalls: 1,
        },
        {
          kind: 'tool',
          toolName: 'memory_search',
          required: true,
          maxCalls: 1,
        },
        { kind: 'join', id: 'ji', wait: 'all' },
        { kind: 'join', id: 'jo', wait: 'all' },
        { kind: 'prose' },
        { kind: 'end' },
      ],
      [
        { id: 'e0', source: 'start', target: 'fork:fo' },
        { id: 'e1', source: 'fork:fo', target: 'tool:lore_search' },
        { id: 'e2', source: 'fork:fo', target: 'fork:fi' },
        { id: 'e3', source: 'tool:lore_search', target: 'join:jo' },
        { id: 'e4', source: 'fork:fi', target: 'tool:knowledge_search' },
        { id: 'e5', source: 'fork:fi', target: 'tool:memory_search' },
        { id: 'e6', source: 'tool:knowledge_search', target: 'join:ji' },
        { id: 'e7', source: 'tool:memory_search', target: 'join:ji' },
        { id: 'e8', source: 'join:ji', target: 'join:jo' },
        { id: 'e9', source: 'join:jo', target: 'prose' },
        { id: 'e10', source: 'prose', target: 'end' },
      ],
      new Map([
        ['lore_search', 'read'],
        ['knowledge_search', 'read'],
        ['memory_search', 'read'],
      ]),
    )
  })

  it('settles outer fork whose arm nests inner fork; drains nested tool audits', async () => {
    const armToolCalls = new Map<string, number>()
    const steps = [
      { kind: 'start' as const },
      { kind: 'fork' as const, id: 'fo', maxStepsPerArm: 6 },
      {
        kind: 'tool' as const,
        toolName: 'lore_search',
        required: true,
        maxCalls: 1 as const,
      },
      { kind: 'fork' as const, id: 'fi', maxStepsPerArm: 3 },
      {
        kind: 'tool' as const,
        toolName: 'knowledge_search',
        required: true,
        maxCalls: 1 as const,
      },
      {
        kind: 'tool' as const,
        toolName: 'memory_search',
        required: true,
        maxCalls: 1 as const,
      },
      { kind: 'join' as const, id: 'ji', wait: 'all' as const },
      { kind: 'join' as const, id: 'jo', wait: 'all' as const },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e0', source: 'start', target: 'fork:fo' },
      { id: 'e1', source: 'fork:fo', target: 'tool:lore_search' },
      { id: 'e2', source: 'fork:fo', target: 'fork:fi' },
      { id: 'e3', source: 'tool:lore_search', target: 'join:jo' },
      { id: 'e4', source: 'fork:fi', target: 'tool:knowledge_search' },
      { id: 'e5', source: 'fork:fi', target: 'tool:memory_search' },
      { id: 'e6', source: 'tool:knowledge_search', target: 'join:ji' },
      { id: 'e7', source: 'tool:memory_search', target: 'join:ji' },
      { id: 'e8', source: 'join:ji', target: 'join:jo' },
      { id: 'e9', source: 'join:jo', target: 'prose' },
      { id: 'e10', source: 'prose', target: 'end' },
    ]

    let rt!: ReturnType<typeof createAgentGraphRuntime>
    rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef, knowledgeDef, memoryDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      parentMaxSteps: 24,
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
      runParallelArms: async (spec) => {
        const { runSubAgentArmsParallel } = await import(
          '../src/agent/agent-subagent-run.js'
        )
        return runSubAgentArmsParallel({
          arms: spec.arms,
          maxStepsPerArm: spec.maxStepsPerArm,
          parentStepsRemaining: rt.parentStepsRemaining(),
          toolDefinitions: [loreDef, knowledgeDef, memoryDef],
          toolMeta: [
            { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
            { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
            { name: 'memory_search', phase: 'read', maxCallsPerTurn: 1 },
          ],
          baseMessages: [{ role: 'user', content: 'query' }],
          runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
          executeTool: async (name) => {
            armToolCalls.set(name, (armToolCalls.get(name) ?? 0) + 1)
            return {
              ok: true as const,
              content: JSON.stringify({ hits: [name] }),
            }
          },
          complete: async ({ tools }): Promise<AssistantModelTurn> => {
            const offered = tools?.[0]?.function.name
            if (!offered) {
              return { content: '', toolCalls: [], finishReason: 'stop' }
            }
            return {
              content: '',
              toolCalls: [
                {
                  id: `c-${offered}`,
                  type: 'function',
                  function: { name: offered, arguments: '{}' },
                },
              ],
              finishReason: 'tool_calls',
            }
          },
        })
      },
    })

    await rt.settlePending()
    assert.equal(rt.settleFault?.(), null)
    assert.equal(rt.currentStage().id, 'prose')
    assert.equal(armToolCalls.get('lore_search'), 1)
    assert.equal(armToolCalls.get('knowledge_search'), 1)
    assert.equal(armToolCalls.get('memory_search'), 1)

    const drained = rt.drainForkJoinResults()
    assert.ok(drained)
    assert.equal(drained!.length, 2)
    const nestedArm = drained!.find((r) =>
      r.auditSteps.some((s) => String(s.armId ?? '').includes('/')),
    )
    assert.ok(
      nestedArm,
      'outer arm that nested fork must surface scoped nested auditSteps',
    )
    assert.ok(nestedArm!.stepsUsed >= 2, 'nested tool steps must count')
    const nestedTools = nestedArm!.toolSummaries.map((t) => t.name).sort()
    assert.deepEqual(nestedTools, ['knowledge_search', 'memory_search'])
  })

  it('settles fork arm with nested branch (else skips tool)', async () => {
    const armToolCalls = new Map<string, number>()
    const steps = [
      { kind: 'start' as const },
      { kind: 'fork' as const, id: 'f', maxStepsPerArm: 4 },
      {
        kind: 'tool' as const,
        toolName: 'lore_search',
        required: true,
        maxCalls: 1 as const,
      },
      {
        kind: 'node' as const,
        id: 'ex',
        type: 'fixture.exists',
        pluginId: 'fixture-plugin-a',
      },
      {
        kind: 'branch' as const,
        id: 'br',
        predicate: { type: 'prev_node_ok' as const, ok: true },
      },
      {
        kind: 'tool' as const,
        toolName: 'knowledge_search',
        required: false,
        maxCalls: 1 as const,
      },
      { kind: 'join' as const, id: 'j', wait: 'all' as const },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e0', source: 'start', target: 'fork:f' },
      { id: 'e1', source: 'fork:f', target: 'tool:lore_search' },
      { id: 'e2', source: 'fork:f', target: 'node:ex' },
      { id: 'e3', source: 'tool:lore_search', target: 'join:j' },
      { id: 'e4', source: 'node:ex', target: 'branch:br' },
      {
        id: 'e5',
        source: 'branch:br',
        target: 'tool:knowledge_search',
        sourceHandle: 'then',
      },
      {
        id: 'e6',
        source: 'branch:br',
        target: 'join:j',
        sourceHandle: 'else',
      },
      { id: 'e7', source: 'tool:knowledge_search', target: 'join:j' },
      { id: 'e8', source: 'join:j', target: 'prose' },
      { id: 'e9', source: 'prose', target: 'end' },
    ]

    let rt!: ReturnType<typeof createAgentGraphRuntime>
    rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef, knowledgeDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
      ],
      parentMaxSteps: 16,
      runNode: async () => ({
        ok: true as const,
        outputs: { ok: false },
      }),
      runParallelArms: async (spec) => {
        const { runSubAgentArmsParallel } = await import(
          '../src/agent/agent-subagent-run.js'
        )
        return runSubAgentArmsParallel({
          arms: spec.arms,
          maxStepsPerArm: spec.maxStepsPerArm,
          parentStepsRemaining: rt.parentStepsRemaining(),
          toolDefinitions: [loreDef, knowledgeDef],
          toolMeta: [
            { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
            { name: 'knowledge_search', phase: 'read', maxCallsPerTurn: 1 },
          ],
          baseMessages: [{ role: 'user', content: 'query' }],
          runNode: async () => ({
            ok: true as const,
            outputs: { ok: false },
          }),
          executeTool: async (name) => {
            armToolCalls.set(name, (armToolCalls.get(name) ?? 0) + 1)
            return {
              ok: true as const,
              content: JSON.stringify({ hits: [name] }),
            }
          },
          complete: async ({ tools }): Promise<AssistantModelTurn> => {
            const offered = tools?.[0]?.function.name
            if (!offered) {
              return { content: '', toolCalls: [], finishReason: 'stop' }
            }
            return {
              content: '',
              toolCalls: [
                {
                  id: `c-${offered}`,
                  type: 'function',
                  function: { name: offered, arguments: '{}' },
                },
              ],
              finishReason: 'tool_calls',
            }
          },
        })
      },
    })

    await rt.settlePending()
    assert.equal(rt.settleFault?.(), null)
    assert.equal(rt.currentStage().id, 'prose')
    assert.equal(armToolCalls.get('lore_search'), 1)
    assert.equal(armToolCalls.get('knowledge_search'), undefined)
  })
})

describe('agent graph runtime G3 composite', () => {
  const toolTpl: AgentGraphTemplate = {
    id: 'read-once',
    title: 'Read once',
    nodes: [
      { kind: 'start' },
      {
        kind: 'tool',
        toolName: 'lore_search',
        required: true,
        maxCalls: 1,
      },
      { kind: 'end' },
    ],
    edges: [
      { id: 't1', source: 'start', target: 'tool:lore_search' },
      { id: 't2', source: 'tool:lore_search', target: 'end' },
    ],
  }

  it('validates sample template and composite refs', () => {
    const sample = seedSampleBranchTemplate()
    validateAgentGraphTemplate(sample, new Map())
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'composite' as const,
        id: 'c1',
        templateId: sample.id,
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'composite:c1' },
      { id: 'e2', source: 'composite:c1', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ]
    validateAgentGraph(steps, edges, new Map())
    validateCompositesAgainstTemplates(steps, edges, [sample])
    assert.equal(needsAgentGraphRuntime(steps, edges), true)
  })

  it('expands composite: settles nested tool then continues to prose', async () => {
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'composite' as const,
        id: 'c1',
        templateId: 'read-once',
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'composite:c1' },
      { id: 'e2', source: 'composite:c1', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ]
    validateAgentGraph(steps, edges, new Map([['lore_search', 'read']]))
    validateCompositesAgainstTemplates(steps, edges, [toolTpl])

    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef],
      toolMeta: [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      templates: [toolTpl],
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
    })

    await rt.settlePending()
    assert.equal(rt.settleFault?.(), null)
    assert.equal(rt.currentStage().offer[0]?.toolName, 'lore_search')

    let loreCalls = 0
    const result = await runAgentLoop({
      messages: [{ role: 'user', content: 'hi' }],
      settlePending: () => rt.settlePending(),
      pipelineFault: () => rt.settleFault?.() ?? null,
      isPipelineComplete: () =>
        rt.currentStage().id === 'end' && !rt.settleFault?.(),
      resolveTools: () => rt.offerToolDefinitions(),
      resolveToolChoice: () => rt.toolChoice(),
      prepareStepMessages: ({ messages }) => {
        const instruction = rt.consumeStageEnterInstruction()
        if (instruction) messages.push({ role: 'user', content: instruction })
      },
      missingStageRequired: () => rt.missingRequired(),
      executeTool: async (name) => {
        const gate = rt.assertCallAllowed(name)
        if (!gate.ok) {
          return { ok: false as const, code: gate.code, detail: gate.detail }
        }
        if (name === 'lore_search') loreCalls += 1
        rt.onToolSuccess(name)
        await rt.settlePending()
        return { ok: true as const, content: '{"hits":[]}' }
      },
      complete: async ({ tools }): Promise<AssistantModelTurn> => {
        const offered = tools?.[0]?.function.name
        if (offered === 'lore_search') {
          return {
            content: '',
            toolCalls: [
              {
                id: 'c-lore',
                type: 'function',
                function: { name: 'lore_search', arguments: '{}' },
              },
            ],
            finishReason: 'tool_calls',
          }
        }
        const turn = {
          content: 'after composite',
          toolCalls: [] as AssistantModelTurn['toolCalls'],
          finishReason: 'stop' as const,
        }
        if (rt.currentStage().kind === 'prose') {
          rt.onProseCommitted()
          await rt.settlePending()
        }
        return turn
      },
    })
    assert.equal(result.ok, true)
    assert.equal(loreCalls, 1)
    assert.equal(result.content, 'after composite')
    assert.equal(rt.currentStage().id, 'end')
  })

  it('unknown template → settleFault', async () => {
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'composite' as const,
        id: 'c1',
        templateId: 'missing',
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'composite:c1' },
      { id: 'e2', source: 'composite:c1', target: 'prose' },
      { id: 'e3', source: 'prose', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef],
      toolMeta: [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      templates: [],
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
    })
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'unknown_template:missing')
  })

  it('preserves parent predicate through sample-branch composite', async () => {
    const sample = seedSampleBranchTemplate()
    const steps = [
      { kind: 'start' as const },
      {
        kind: 'tool' as const,
        toolName: 'lore_search',
        required: true,
        maxCalls: 1,
      },
      {
        kind: 'composite' as const,
        id: 'c1',
        templateId: sample.id,
      },
      {
        kind: 'branch' as const,
        id: 'after',
        predicate: { type: 'prev_tool_ok' as const, ok: true },
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_patch',
        required: true,
        maxCalls: 1,
      },
      {
        kind: 'tool' as const,
        toolName: 'trace_init',
        required: true,
        maxCalls: 1,
      },
      { kind: 'prose' as const },
      { kind: 'end' as const },
    ]
    const edges = [
      { id: 'e1', source: 'start', target: 'tool:lore_search' },
      { id: 'e2', source: 'tool:lore_search', target: 'composite:c1' },
      { id: 'e3', source: 'composite:c1', target: 'branch:after' },
      {
        id: 'e4',
        source: 'branch:after',
        target: 'tool:trace_patch',
        sourceHandle: 'then',
      },
      {
        id: 'e5',
        source: 'branch:after',
        target: 'tool:trace_init',
        sourceHandle: 'else',
      },
      { id: 'e6', source: 'tool:trace_patch', target: 'prose' },
      { id: 'e7', source: 'tool:trace_init', target: 'prose' },
      { id: 'e8', source: 'prose', target: 'end' },
    ]
    const rt = createAgentGraphRuntime({
      steps,
      edges,
      toolDefinitions: [loreDef, patchDef, initDef],
      toolMeta: [
        { name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 },
        { name: 'trace_patch', phase: 'write', maxCallsPerTurn: 1 },
        { name: 'trace_init', phase: 'write', maxCallsPerTurn: 1 },
      ],
      templates: [sample],
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
    })
    await rt.settlePending()
    assert.equal(rt.currentStage().offer[0]?.toolName, 'lore_search')
    rt.onToolSuccess('lore_search')
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), null)
    // sample-branch 无 tool 更新谓词；须保留 lore 成功 → then = trace_patch
    assert.equal(rt.currentStage().offer[0]?.toolName, 'trace_patch')
  })

  it('shares tool call budget across composite boundary', async () => {
    const tpl: AgentGraphTemplate = {
      id: 'use-lore',
      nodes: [
        { kind: 'start' },
        {
          kind: 'tool',
          toolName: 'lore_search',
          required: true,
          maxCalls: 1,
        },
        { kind: 'end' },
      ],
      edges: [
        { id: 'a', source: 'start', target: 'tool:lore_search' },
        { id: 'b', source: 'tool:lore_search', target: 'end' },
      ],
    }
    const rt = createAgentGraphRuntime({
      steps: [
        { kind: 'start' as const },
        { kind: 'composite' as const, id: 'c1', templateId: 'use-lore' },
        { kind: 'prose' as const },
        { kind: 'end' as const },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'composite:c1' },
        { id: 'e2', source: 'composite:c1', target: 'prose' },
        { id: 'e3', source: 'prose', target: 'end' },
      ],
      toolDefinitions: [loreDef],
      toolMeta: [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      templates: [tpl],
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
    })
    await rt.settlePending()
    rt.onToolSuccess('lore_search')
    await rt.settlePending()
    // 子图计数落在父 runtime 共享 Map 上
    assert.equal(rt.successfulCallCount('lore_search'), 1)
    assert.equal(rt.currentStage().id, 'prose')
  })

  it('composite without outgoing edge → composite_no_out latch', async () => {
    const tpl: AgentGraphTemplate = {
      id: 'empty-pass',
      nodes: [
        { kind: 'start' },
        { kind: 'end' },
      ],
      edges: [{ id: 'a', source: 'start', target: 'end' }],
    }
    const rt = createAgentGraphRuntime({
      steps: [
        { kind: 'start' as const },
        { kind: 'composite' as const, id: 'c1', templateId: 'empty-pass' },
        { kind: 'prose' as const },
        { kind: 'end' as const },
      ],
      // 故意不连 composite→prose
      edges: [
        { id: 'e1', source: 'start', target: 'composite:c1' },
        { id: 'e3', source: 'prose', target: 'end' },
      ],
      toolDefinitions: [loreDef],
      toolMeta: [{ name: 'lore_search', phase: 'read', maxCallsPerTurn: 1 }],
      templates: [tpl],
      runNode: async () => ({ ok: true as const, outputs: { ok: true } }),
    })
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'composite_no_out')
    await rt.settlePending()
    assert.equal(rt.settleFault?.(), 'composite_no_out')
  })
})
