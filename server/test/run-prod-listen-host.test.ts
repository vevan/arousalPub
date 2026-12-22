import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  probeHostForListen,
  publicUrlForListen,
} from '../../scripts/dev-config.mjs'

describe('run-prod listen host', () => {
  it('falls back to loopback when listen host is wildcard', () => {
    assert.equal(probeHostForListen('0.0.0.0'), '127.0.0.1')
    assert.equal(probeHostForListen('::'), '::1')
    assert.equal(probeHostForListen('[::]'), '::1')
  })

  it('probes the configured non-loopback host', () => {
    assert.equal(probeHostForListen('192.168.1.8'), '192.168.1.8')
    assert.equal(probeHostForListen('127.0.0.1'), '127.0.0.1')
  })

  it('prints a URL aligned with the real listen host', () => {
    assert.equal(publicUrlForListen('0.0.0.0', 3450), 'http://127.0.0.1:3450/')
    assert.equal(publicUrlForListen('::', 3450), 'http://[::1]:3450/')
    assert.equal(
      publicUrlForListen('192.168.1.8', 3450),
      'http://192.168.1.8:3450/',
    )
    assert.equal(publicUrlForListen('::1', 3450), 'http://[::1]:3450/')
  })
})
