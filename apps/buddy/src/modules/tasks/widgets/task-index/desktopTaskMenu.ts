import type { DropdownOption, DropdownProps } from 'naive-ui'
import { Archive20Regular } from '@vicons/fluent'
import { h } from 'vue'
import DesktopIcon from '@/shared/ui/icon/DesktopIcon.vue'

// 沿用空间菜单的紧凑规格（small、13px 字号、14px 图标、28/12 前后缀间距），颜色沿用全局主题。
export const desktopTaskMenuThemeOverrides: NonNullable<DropdownProps['themeOverrides']> = {
  fontSizeSmall: '13px',
  optionIconSizeSmall: '14px',
  optionIconPrefixWidthSmall: '28px',
  optionSuffixWidthSmall: '12px',
}

// 共享菜单图标不单独写死 size，统一跟随主题的 --n-option-icon-size（子菜单同样继承）。
export const desktopTaskMenuIcons = {
  archive: () => h(DesktopIcon, { component: Archive20Regular }),
  delete: () => h(DesktopIcon, { name: 'delete', class: 'text-danger' }),
  edit: () => h(DesktopIcon, { name: 'edit' }),
  pin: (pinMode: 'pin' | 'unpin') => () => h(DesktopIcon, { name: pinMode === 'pin' ? 'windowPin' : 'pinOff' }),
}

export function desktopTaskMenuDivider(key: string): DropdownOption {
  return { key, type: 'divider' }
}

export function desktopTaskPinMenuOption(options: {
  pinMode?: 'pin' | 'unpin'
  label: string
  show?: boolean
}): DropdownOption {
  return {
    icon: desktopTaskMenuIcons.pin(options.pinMode ?? 'unpin'),
    key: 'pin',
    label: options.label,
    show: options.show,
  }
}

export function desktopTaskArchiveMenuOption(label: string, disabled?: boolean): DropdownOption {
  return {
    icon: desktopTaskMenuIcons.archive,
    key: 'archive',
    label,
    disabled,
  }
}

// 末尾统一为删除分组：前置分隔线 + 全局主题危险色的图标与文案。
export function desktopTaskDeleteMenuGroup(label: string): DropdownOption[] {
  return [
    desktopTaskMenuDivider('delete-divider'),
    {
      icon: desktopTaskMenuIcons.delete,
      key: 'delete',
      label: () => h('span', { class: 'text-danger' }, label),
    },
  ]
}
