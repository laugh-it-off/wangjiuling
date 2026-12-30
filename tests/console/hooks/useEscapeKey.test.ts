// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useEscapeKey } from '../../../console/src/hooks/useEscapeKey'

function Harness(props: {
  first: () => void
  second: () => void
  secondActive: boolean
}) {
  useEscapeKey(true, props.first)
  useEscapeKey(props.secondActive, props.second)
  return null
}

afterEach(() => cleanup())

describe('useEscapeKey', () => {
  it('closes only the topmost active modal and falls back after it closes', () => {
    const first = vi.fn()
    const second = vi.fn()
    const view = render(
      createElement(Harness, { first, second, secondActive: true })
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()

    view.rerender(createElement(Harness, { first, second, secondActive: false }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(first).toHaveBeenCalledTimes(1)
  })
})
