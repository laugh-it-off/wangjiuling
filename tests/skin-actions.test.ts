import { describe, expect, it } from 'vitest'
import { buildSkinActions, serializeSkinActions } from '../app/core/skin-actions.mjs'

describe('skin action registry', () => {
  it('keeps fixed groups but does not map legacy emote animations into click actions', () => {
    const actions: any = buildSkinActions({
      skinId: 'INTP',
      baseAnimations: {
        'state.idle': { file: 'webm/idle.webm', loop: true },
        'emote.happy': { file: 'webm/happy.webm', loop: false },
        'emote.shy': { file: 'webm/shy.webm', loop: false },
        'emote.mutter': { file: 'webm/mutter.webm', loop: false },
        'emote.dragged': {
          file: 'webm/drag.webm',
          loop: false,
          holdStart: 1.5,
          holdEnd: 7.9,
          fallStart: 8
        },
        'state.sleep': { seq: [{ file: 'webm/sleep.webm', loop: true }] },
        'state.sleep.start': { file: 'webm/sleep-start.webm', loop: false }
      }
    })

    expect(actions.core.idle).toEqual(['state.idle'])
    expect(actions.core.click).toEqual([])
    expect(actions.core.mutter).toEqual(['emote.mutter'])
    expect(actions.core.dragged).toEqual(['emote.dragged'])
    expect(actions.core.sleep).toEqual(['state.sleep', 'state.sleep.start'])
    expect(actions.customActions).toEqual([])
    expect(actions.animations['emote.happy'].label).toBeUndefined()
    expect(actions.animations['emote.dragged'].holdStart).toBe(1.5)
  })

  it('auto-generates click and custom action semantics and normalizes triggers', () => {
    const actions: any = buildSkinActions({
      skinId: 'custom-demo',
      baseAnimations: {},
      actions: {
        schemaVersion: 1,
        skinId: 'custom-demo',
        core: {
          idle: { file: 'actions/idle.webm', loop: true },
          click: [{ id: 'smile', name: '微笑回应', file: 'actions/smile.webm' }]
        },
        customActions: [
          {
            id: 'wave',
            name: '挥手',
            file: 'actions/wave.webm',
            loop: false,
            triggers: [
              { type: 'auto', weight: 2, minEnergy: 5, moodBias: 0.4, social: true },
              { type: 'festival', holiday: 'mid-autumn' }
            ]
          }
        ]
      }
    })

    expect(actions.core.idle).toEqual(['state.idle'])
    expect(actions.core.click).toEqual(['click.smile'])
    expect(actions.animations['click.smile'].label).toBe('微笑回应')
    expect(actions.customActions[0].semantic).toBe('custom.wave')
    expect(actions.animations['custom.wave'].label).toBe('挥手')
    expect(actions.customActions[0].autoTriggers[0]).toMatchObject({
      weight: 2,
      minEnergy: 5,
      moodBias: 0.4,
      social: true
    })
    expect(actions.customActions[0].festivalTriggers[0]).toMatchObject({
      holiday: 'mid-autumn',
      oncePerOccurrence: true
    })
  })

  it('replaces the click group when actions.json declares core.click', () => {
    const actions: any = buildSkinActions({
      skinId: 'INTP',
      baseAnimations: {
        'state.idle': { file: 'idle.webm' },
        'emote.happy': { file: 'happy.webm' },
        'emote.shy': { file: 'shy.webm' }
      },
      actions: {
        core: {
          click: [{ id: 'wave', name: '挥手', file: 'wave.webm' }]
        }
      }
    })
    expect(actions.core.click).toEqual(['click.wave'])
    expect(actions.core.click).not.toContain('emote.happy')
  })

  it('ignores malformed entries and reports warnings instead of throwing', () => {
    const actions: any = buildSkinActions({
      skinId: 'broken',
      baseAnimations: { 'state.idle': { file: 'idle.webm' } },
      actions: {
        core: { click: [{ id: 'x' }, { id: 'ok', file: 'ok.webm' }] },
        customActions: [
          { id: 'nofile', name: '无文件' },
          { id: 'bad', name: '坏触发器', file: 'bad.webm', triggers: 'nope' }
        ]
      }
    })
    expect(actions.core.click).toEqual(['click.ok'])
    expect(actions.warnings.length).toBeGreaterThan(0)
    expect(actions.customActions.map((a: any) => a.id)).toEqual(['bad'])
  })

  it('does not treat old emote animations as click actions', () => {
    const actions: any = buildSkinActions({
      skinId: 'legacy',
      baseAnimations: {
        'emote.happy': { file: 'happy.webm' },
        'emote.shy': { file: 'shy.webm' }
      }
    })
    expect(actions.core.click).toEqual([])
  })

  it('normalizes an explicit legacy click entry to a new click semantic', () => {
    const actions: any = buildSkinActions({
      skinId: 'INTP',
      baseAnimations: {
        'state.idle': { file: 'idle.webm' },
        'emote.happy': { file: 'old-happy.webm' }
      },
      actions: {
        core: {
          click: [
            { semantic: 'emote.happy', name: '新开心', file: 'new-happy.webm', label: '新开心' },
            { id: 'wave', name: '挥手', file: 'wave.webm' }
          ]
        }
      }
    })
    expect(actions.core.click).toEqual(['click.a1', 'click.wave'])
    expect(actions.animations['click.a1'].file).toBe('new-happy.webm')
    expect(actions.animations['click.a1'].label).toBe('新开心')
  })

  it('supports deleting groups/entries and serializing the effective manifest', () => {
    const actions: any = buildSkinActions({
      skinId: 'INTP',
      baseAnimations: {
        'state.idle': { file: 'idle.webm' },
        'emote.mutter': { file: 'mutter.webm' },
        'emote.dragged': { file: 'drag.webm', holdStart: 1, holdEnd: 2, fallStart: 3 },
        'state.sleep': { seq: [{ file: 'sleep.webm', loop: true }] },
        'state.sleep.end': { file: 'wake.webm' }
      },
      actions: {
        core: {
          idle: [{ semantic: 'state.idle', file: 'idle.webm', loop: true }],
          mutter: [],
          dragged: [{ semantic: 'emote.dragged', file: 'drag.webm', holdStart: 1.5, holdEnd: 4, fallStart: 4.5 }],
          sleep: [{ semantic: 'state.sleep', file: 'sleep.webm', loop: true }],
          click: []
        }
      }
    })
    expect(actions.core.mutter).toEqual([])
    expect(actions.animations['emote.mutter']).toBeUndefined()
    expect(actions.core.sleep).toEqual(['state.sleep'])
    expect(actions.animations['state.sleep.end']).toBeUndefined()
    expect(actions.animations['emote.dragged'].holdEnd).toBe(4)

    const manifest: any = serializeSkinActions(actions)
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.core.mutter).toEqual([])
    expect(manifest.core.idle[0]).toMatchObject({
      semantic: 'state.idle',
      file: 'idle.webm',
      loop: true
    })
    expect(manifest.core.dragged[0]).toMatchObject({
      semantic: 'emote.dragged',
      holdStart: 1.5,
      holdEnd: 4,
      fallStart: 4.5
    })
    expect(manifest.customActions).toEqual([])
  })

  it('round-trips a legacy INTP-like skin through serialize + reload', () => {
    const base = {
      'state.idle': { file: 'idle.webm', loop: true },
      'emote.happy': { file: 'happy.webm' },
      'emote.shy': { file: 'shy.webm' },
      'emote.mutter': { file: 'mutter.webm' },
      'emote.dragged': { file: 'drag.webm', holdStart: 1.5, holdEnd: 7.9, fallStart: 8 },
      'state.sleep': { seq: [{ file: 'sleep.webm', loop: true }] },
      'state.sleep.end': { file: 'wake.webm' }
    }
    const before: any = buildSkinActions({ skinId: 'INTP', baseAnimations: base })
    const manifest: any = serializeSkinActions(before)
    const after: any = buildSkinActions({
      skinId: 'INTP',
      baseAnimations: base,
      actions: manifest
    })
    expect(after.core).toEqual(before.core)
    expect(after.core.click).toEqual([])
    expect(after.core.sleep).toEqual(['state.sleep', 'state.sleep.end'])
    expect(after.animations['emote.dragged']).toMatchObject({
      holdStart: 1.5,
      holdEnd: 7.9,
      fallStart: 8
    })
  })

  it('does not serialize absolute runtime sources inside sequence parts', () => {
    const actions: any = buildSkinActions({
      skinId: 'demo',
      actions: {
        core: {
          sleep: [
            {
              semantic: 'state.sleep',
              file: 'sleep.webm',
              seq: [
                {
                  semantic: 'state.sleep.start',
                  file: 'sleep-start.webm',
                  src: 'file:///old-machine/sleep-start.webm'
                }
              ]
            }
          ]
        }
      }
    })
    const manifest: any = serializeSkinActions(actions)
    expect(manifest.core.sleep[0].seq[0].src).toBeUndefined()
    expect(manifest.core.sleep[0].seq[0].file).toBe('sleep-start.webm')
  })

})
