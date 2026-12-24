// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  AriaButton,
  AriaDialog,
  AriaMenu,
  AriaPopover,
  AriaSelect,
  PortalScope,
  usePortalScopeContainer,
} from '../src/aria'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('CSS', {
    escape: (value: string) => value.replace(/([^\w-])/g, '\\$1'),
  })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  if (!HTMLElement.prototype.hasPointerCapture) {
    HTMLElement.prototype.hasPointerCapture = () => false
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PortalScope', () => {
  it('mounts overlays inside its self-managed scoped container instead of escaping to document.body', async () => {
    const user = userEvent.setup()
    render(
      <PortalScope className="sw-workbench-root" theme="light">
        <AriaPopover
          trigger={<AriaButton>查看详情</AriaButton>}
          title="浮层标题"
        >
          浮层正文
        </AriaPopover>
      </PortalScope>,
    )

    const scope = document.querySelector<HTMLElement>('[data-slot="aria-portal-scope"]')
    expect(scope).toBeTruthy()
    expect(scope?.getAttribute('data-theme')).toBe('light')

    await user.click(screen.getByRole('button', { name: '查看详情' }))

    const dialog = await screen.findByRole('dialog', { name: '浮层标题' })
    expect(scope?.contains(dialog)).toBe(true)
    expect(within(dialog).getByText('浮层正文')).toBeTruthy()
  })

  it('portals overlays into an explicit external container ref and exposes it via usePortalScopeContainer', async () => {
    const user = userEvent.setup()
    let capturedContainer: HTMLElement | null = null

    function Probe({ tick }: { tick: number }) {
      const container = usePortalScopeContainer()
      React.useEffect(() => {
        capturedContainer = container
      }, [container, tick])
      return null
    }

    function Harness() {
      const hostRef = React.useRef<HTMLDivElement | null>(null)
      const [tick, setTick] = React.useState(0)
      return (
        <div>
          <div ref={hostRef} data-testid="custom-portal-host" />
          <PortalScope container={hostRef}>
            <Probe tick={tick} />
            <AriaDialog
              trigger={
                <AriaButton onPress={() => setTick((n) => n + 1)}>
                  打开外部容器弹窗
                </AriaButton>
              }
              title="容器定向弹窗"
            >
              内容位于外部容器内
            </AriaDialog>
          </PortalScope>
        </div>
      )
    }

    render(<Harness />)
    const host = screen.getByTestId('custom-portal-host')

    await user.click(screen.getByRole('button', { name: '打开外部容器弹窗' }))
    const dialog = await screen.findByRole('dialog', { name: '容器定向弹窗' })
    expect(host.contains(dialog)).toBe(true)
    await waitFor(() => {
      expect(capturedContainer).toBe(host)
    })
  })
})

describe('AriaButton', () => {
  it('supports variants, keyboard Enter/Space activation, focus-visible state, and accessible disabled state', async () => {
    const user = userEvent.setup()
    const onPrimary = vi.fn()
    const onDisabled = vi.fn()

    render(
      <PortalScope>
        <AriaButton variant="primary" onPress={onPrimary}>
          提交
        </AriaButton>
        <AriaButton variant="secondary">取消</AriaButton>
        <AriaButton variant="ghost">重置</AriaButton>
        <AriaButton variant="destructive" isDisabled onPress={onDisabled}>
          删除
        </AriaButton>
      </PortalScope>,
    )

    const primary = screen.getByRole('button', { name: '提交' })
    expect(primary.getAttribute('data-variant')).toBe('primary')

    await user.tab()
    expect(document.activeElement).toBe(primary)
    expect(primary.hasAttribute('data-focus-visible')).toBe(true)

    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onPrimary).toHaveBeenCalledTimes(2)

    const disabledBtn = screen.getByRole('button', { name: '删除' })
    expect(disabledBtn.getAttribute('data-variant')).toBe('destructive')
    expect(disabledBtn.hasAttribute('disabled')).toBe(true)
    expect(disabledBtn.hasAttribute('data-disabled')).toBe(true)

    await user.click(disabledBtn)
    expect(onDisabled).not.toHaveBeenCalled()
  })
})

describe('AriaSelect', () => {
  it('expands inside PortalScope, navigates options via keyboard, skips disabled items, and commits selection', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <PortalScope>
        <AriaSelect
          label="状态"
          placeholder="选择状态"
          onSelectionChange={onChange}
          options={[
            { id: 'draft', label: '草稿' },
            { id: 'locked', label: '已锁定', disabled: true },
            { id: 'published', label: '已发布', description: '全员可见' },
          ]}
        />
      </PortalScope>,
    )

    const scope = document.querySelector<HTMLElement>('[data-slot="aria-portal-scope"]')!
    const trigger = screen.getByRole('button', { name: /状态/ })

    await user.tab()
    expect(document.activeElement).toBe(trigger)

    await user.keyboard('{Enter}')
    const listbox = await screen.findByRole('listbox')
    expect(scope.contains(listbox)).toBe(true)

    const lockedOption = screen.getByRole('option', { name: '已锁定' })
    expect(lockedOption.getAttribute('aria-disabled')).toBe('true')

    // ArrowDown from first item ('draft') skips disabled 'locked' and lands on 'published'.
    await user.keyboard('{ArrowDown}{Enter}')

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith('published')
    })
    expect(trigger.textContent).toContain('已发布')
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('AriaMenu', () => {
  it('renders default more-actions trigger, separators, and invokes callbacks on keyboard and click actions', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    const onDelete = vi.fn()
    const onMenuAction = vi.fn()

    render(
      <PortalScope>
        <AriaMenu
          triggerLabel="行操作"
          onAction={onMenuAction}
          items={[
            { id: 'edit', label: '编辑条目', shortcut: 'E', onAction: onEdit },
            { id: 'archive', label: '归档', disabled: true },
            { type: 'separator' },
            {
              id: 'delete',
              label: '删除条目',
              tone: 'destructive',
              onAction: onDelete,
            },
          ]}
        />
      </PortalScope>,
    )

    const scope = document.querySelector<HTMLElement>('[data-slot="aria-portal-scope"]')!
    const trigger = screen.getByRole('button', { name: '行操作' })

    await user.click(trigger)
    const menu = await screen.findByRole('menu', { name: '行操作' })
    expect(scope.contains(menu)).toBe(true)
    expect(within(menu).getByRole('separator')).toBeTruthy()

    const deleteItem = within(menu).getByRole('menuitem', { name: '删除条目' })
    expect(deleteItem.getAttribute('data-tone')).toBe('destructive')

    // Pointer click focuses the menu container; ArrowDown -> 'edit', ArrowDown skips disabled 'archive' -> 'delete'.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onMenuAction).toHaveBeenCalledWith('delete')
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('AriaDialog and AriaPopover', () => {
  it('closes AriaDialog on Escape and restores focus to the opener button', async () => {
    const user = userEvent.setup()

    render(
      <PortalScope>
        <AriaDialog
          trigger={<AriaButton variant="primary">打开对话框</AriaButton>}
          title="确认变更"
          description="请核对关键字段后再保存。"
          footer={(close) => (
            <AriaButton variant="secondary" onPress={close}>
              关闭窗口
            </AriaButton>
          )}
        >
          <input aria-label="备注" placeholder="输入说明" />
        </AriaDialog>
      </PortalScope>,
    )

    const scope = document.querySelector<HTMLElement>('[data-slot="aria-portal-scope"]')!
    const opener = screen.getByRole('button', { name: '打开对话框' })

    await user.click(opener)
    const dialog = await screen.findByRole('dialog', { name: '确认变更' })
    expect(scope.contains(dialog)).toBe(true)
    expect(within(dialog).getByText('请核对关键字段后再保存。')).toBeTruthy()

    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(opener)
    })
  })

  it('closes AriaPopover on Escape and restores focus to its trigger', async () => {
    const user = userEvent.setup()

    render(
      <PortalScope>
        <AriaPopover
          trigger={<AriaButton>筛选说明</AriaButton>}
          title="快捷筛选"
        >
          {(close) => (
            <AriaButton variant="ghost" onPress={close}>
              知道了
            </AriaButton>
          )}
        </AriaPopover>
      </PortalScope>,
    )

    const trigger = screen.getByRole('button', { name: '筛选说明' })
    await user.click(trigger)
    expect(await screen.findByRole('dialog', { name: '快捷筛选' })).toBeTruthy()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    })
  })
})

describe('aria.css CBS token & hygiene contract', () => {
  it('uses CBS semantic variables with zero bare pixel literals, zero hex colors, and reduced-motion support', () => {
    const css = readFileSync(resolve(__dirname, '../src/aria/aria.css'), 'utf8')
    expect(css).toContain('--sw-accent')
    expect(css).toContain('--sw-border')
    expect(css).toContain('--sw-surface')
    expect(css).toContain('--sw-control-height')
    expect(css).toContain('--sw-fs-body')
    expect(css).toContain('data-focus-visible')
    expect(css).toContain('prefers-reduced-motion: reduce')
    expect(css).not.toMatch(/\b\d+(?:\.\d+)?px\b/)
    expect(css).not.toMatch(/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i)
  })
})
