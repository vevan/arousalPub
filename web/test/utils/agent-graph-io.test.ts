import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  AGENT_GRAPH_EXPORT_KIND,
  buildAgentGraphExport,
  parseAgentGraphImport,
} from '../../src/utils/agent-graph-io.js'

const sampleRoot = {
  nodes: [
    { kind: 'start' as const },
    { kind: 'prose' as const },
    { kind: 'end' as const },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'prose' },
    { id: 'e2', source: 'prose', target: 'end' },
  ],
  positions: { start: { x: 0, y: 0 } },
}

describe('agent-graph-io', () => {
  it('build + parse round-trip via export envelope', () => {
    const envelope = buildAgentGraphExport({
      nodes: sampleRoot.nodes,
      edges: sampleRoot.edges,
      positions: sampleRoot.positions,
      templates: [
        {
          id: 'tpl_a',
          title: 'A',
          nodes: [{ kind: 'start' }, { kind: 'end' }],
          edges: [{ id: 'te', source: 'start', target: 'end' }],
        },
      ],
    })
    assert.equal(envelope.kind, AGENT_GRAPH_EXPORT_KIND)
    assert.equal(envelope.schemaVersion, 1)
    const parsed = parseAgentGraphImport(envelope)
    assert.equal(parsed.root.nodes.length, 3)
    assert.equal(parsed.templates.length, 1)
    assert.equal(parsed.templates[0]?.id, 'tpl_a')
    assert.deepEqual(parsed.root.positions, sampleRoot.positions)
  })

  it('accepts bare agent-graph.json document', () => {
    const parsed = parseAgentGraphImport({
      schemaVersion: 1,
      root: sampleRoot,
      templates: [],
    })
    assert.equal(parsed.root.nodes.length, 3)
    assert.equal(parsed.templates.length, 0)
  })

  it('rejects unknown kind / schema', () => {
    assert.throws(
      () => parseAgentGraphImport({ kind: 'other', schemaVersion: 1, graph: {} }),
      /agent_graph_import_invalid/,
    )
    assert.throws(
      () =>
        parseAgentGraphImport({
          kind: AGENT_GRAPH_EXPORT_KIND,
          schemaVersion: 2,
          graph: { schemaVersion: 1, root: sampleRoot },
        }),
      /agent_graph_import_schema/,
    )
  })

  it('rejects malformed templates', () => {
    assert.throws(
      () =>
        parseAgentGraphImport({
          schemaVersion: 1,
          root: sampleRoot,
          templates: [{ title: 'no-id', nodes: [] }],
        }),
      /agent_graph_import_invalid/,
    )
    assert.throws(
      () =>
        parseAgentGraphImport({
          schemaVersion: 1,
          root: sampleRoot,
          templates: 'bad',
        }),
      /agent_graph_import_invalid/,
    )
  })
})
