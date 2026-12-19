export type Cua = { pct: number; resetsAt?: string }
export type Chung = { nam: Cua | null; tuan: Cua | null; luc: number }
export type Loi = { msg: string; luc: number }

declare module 'claude-code' {
  interface PluginState {
    'thanh-muc-su-dung': {
      chung: Chung | null
      loi: Loi | null
      ngucanh: number | null
    }
  }
}
