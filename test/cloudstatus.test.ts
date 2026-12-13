import { describe, expect, it } from 'vitest'
import { resolveCloudStatus } from '../src/main/cloudstatus'

describe('Windows cloud file status', () => {
  it('distinguishes online-only, downloaded, and pinned placeholders', () => {
    expect(resolveCloudStatus(0x400000, 0x29, 0, false)).toEqual({ status: 'online' })
    expect(resolveCloudStatus(0, 0x09, 0, false)).toEqual({ status: 'local' })
    expect(resolveCloudStatus(0x80000, 0x09, 0, false)).toEqual({ status: 'pinned' })
    expect(resolveCloudStatus(0x480000, 0x29, 0, false)).toEqual({ status: 'online' })
  })

  it('uses transfer information when the provider supplies it', () => {
    expect(resolveCloudStatus(0x80000, 0x09, 0x04, false)).toEqual({ status: 'syncing' })
    expect(resolveCloudStatus(0, 0, 0x01, false)).toEqual({ status: 'pending' })
    expect(resolveCloudStatus(0, 0x01, 0, false)).toEqual({ status: 'pending' })
    expect(resolveCloudStatus(0, 0x01, 0x08, false)).toEqual({ status: 'paused' })
    expect(resolveCloudStatus(0, 0x01, 0x14, true)).toEqual({ status: 'error', shared: true })
  })

  it('leaves ordinary files and invalid placeholder states unmarked', () => {
    expect(resolveCloudStatus(0x80000, 0, 0, false)).toEqual({})
    expect(resolveCloudStatus(0, 0xffffffff, 0, false)).toEqual({})
    expect(resolveCloudStatus(0, 0, 0, true)).toEqual({ shared: true })
  })
})
