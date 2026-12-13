/** False after `/ste off`; the lint, the Stop gate and the subagent note follow it. */
export type Ste100IsOn = boolean

declare module 'claude-code' {
  interface PluginState {
    ste100: { isOn: Ste100IsOn }
  }
}
