import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { commitAgentSettingsWrites } from '../src/agent/agent-settings-commit.js'
import type { AgentGraphDocument, AgentSettingsDocument } from '../src/agent/agent-settings-types.js'
import { seedMinimalAgentGraph } from '../src/agent/agent-graph.js'

function settingsDoc(mode: 'on' | 'off'): AgentSettingsDocument {
  return { schemaVersion: 1, agentMode: mode }
}

function graphDoc(label: string): AgentGraphDocument {
  const seed = seedMinimalAgentGraph()
  return {
    schemaVersion: 1,
    root: {
      nodes: seed.nodes,
      edges: seed.edges,
      positions: seed.positions,
    },
    updatedAt: label,
  }
}

describe('commitAgentSettingsWrites', () => {
  it('writes graph then settings on success', async () => {
    const order: string[] = []
    const currentGraph = graphDoc('old')
    const nextGraph = graphDoc('new')
    const currentSettings = settingsDoc('off')
    const nextSettings = settingsDoc('on')

    const result = await commitAgentSettingsWrites({
      userId: 'u1',
      currentSettings,
      currentGraph,
      nextGraph,
      nextSettings,
      writeGraph: async (doc) => {
        order.push(`graph:${doc.updatedAt}`)
        return doc
      },
      writeSettings: async (doc) => {
        order.push(`settings:${doc.agentMode}`)
        return { ...doc, updatedAt: 's' }
      },
    })

    assert.deepEqual(order, ['graph:new', 'settings:on'])
    assert.equal(result.settings.agentMode, 'on')
    assert.equal(result.graph.updatedAt, 'new')
  })

  it('rolls graph back when settings write fails', async () => {
    const order: string[] = []
    const currentGraph = graphDoc('old')
    const nextGraph = graphDoc('new')

    await assert.rejects(
      () =>
        commitAgentSettingsWrites({
          userId: 'u1',
          currentSettings: settingsDoc('off'),
          currentGraph,
          nextGraph,
          nextSettings: settingsDoc('on'),
          writeGraph: async (doc) => {
            order.push(`graph:${doc.updatedAt}`)
            return doc
          },
          writeSettings: async () => {
            order.push('settings:fail')
            throw new Error('mode_disk_full')
          },
        }),
      /mode_disk_full/,
    )

    assert.deepEqual(order, ['graph:new', 'settings:fail', 'graph:old'])
  })

  it('does not touch graph when only settings fail without graph write', async () => {
    const order: string[] = []
    await assert.rejects(
      () =>
        commitAgentSettingsWrites({
          userId: 'u1',
          currentSettings: settingsDoc('off'),
          currentGraph: graphDoc('old'),
          nextGraph: null,
          nextSettings: settingsDoc('on'),
          writeGraph: async (doc) => {
            order.push(`graph:${doc.updatedAt}`)
            return doc
          },
          writeSettings: async () => {
            order.push('settings:fail')
            throw new Error('mode_fail')
          },
        }),
      /mode_fail/,
    )
    assert.deepEqual(order, ['settings:fail'])
  })

  it('reports rollback failure then rethrows mode error', async () => {
    const reports: unknown[] = []
    await assert.rejects(
      () =>
        commitAgentSettingsWrites({
          userId: 'u1',
          currentSettings: settingsDoc('off'),
          currentGraph: graphDoc('old'),
          nextGraph: graphDoc('new'),
          nextSettings: settingsDoc('on'),
          writeGraph: async (doc) => {
            if (doc.updatedAt === 'old') throw new Error('rollback_boom')
            return doc
          },
          writeSettings: async () => {
            throw new Error('mode_fail')
          },
          onRollbackFailed: (rollbackErr, modeErr) => {
            reports.push([
              (rollbackErr as Error).message,
              (modeErr as Error).message,
            ])
          },
        }),
      /mode_fail/,
    )
    assert.deepEqual(reports, [['rollback_boom', 'mode_fail']])
  })
})
