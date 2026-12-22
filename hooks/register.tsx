import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Chung, Cua, Loi } from '../types'

// Số chung (5 giờ, Tuần) của cả tài khoản nằm trong $.store, mọi phiên dùng chung.
// Mỗi phiên chép số đó vào $.state để vẽ; Ngữ cảnh là số riêng của phiên.
const chungA = atom({ plugin: 'thanh-muc-su-dung', key: 'chung' } as const, null)
const loiA = atom({ plugin: 'thanh-muc-su-dung', key: 'loi' } as const, null)
const ngucanhA = atom({ plugin: 'thanh-muc-su-dung', key: 'ngucanh' } as const, null)

const HOI_MOI = 60_000 // mỗi phút 1 lần hỏi get_usage
const DOC_MOI = 5_000 // mỗi phiên đọc lại $.store 5 giây 1 lần
const THU = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']

type $T = EngineInterface

const gio = (iso?: string) => {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return { hm: `${hh}:${mm}`, thu: THU[d.getDay()] }
}

const lamTron = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null

// Đọc kết quả get_usage: structuredContent, hoặc JSON trong khối chữ đầu tiên.
const docKetQua = (res: { content: readonly unknown[]; structuredContent?: unknown; isError: boolean }) => {
  let body: any = res.structuredContent
  if (!body) {
    const khoi = res.content.find((c: any) => c && c.type === 'text') as { text?: string } | undefined
    if (!khoi?.text) throw new Error('get_usage không trả chữ nào')
    if (res.isError) throw new Error(khoi.text.slice(0, 200))
    body = JSON.parse(khoi.text)
  }
  const plan = body?.plan
  if (!plan || plan.status !== 'ok') {
    throw new Error(`plan ${plan?.status ?? 'thiếu'}${plan?.note ? `: ${plan.note}` : ''}`)
  }
  const tim = (nhan: string): Cua | null => {
    const w = (plan.windows ?? []).find((x: any) => x?.label === nhan)
    const pct = lamTron(w?.percentUsed)
    return pct === null ? null : { pct, resetsAt: w.resetsAt }
  }
  return { nam: tim('5-hour limit'), tuan: tim('Weekly · all models') }
}

const giong = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// Ghi % tuần của gói Claude ra file med-goi-claude.json trong thư mục cài đặt Claude
// (cạnh med-token-tuan.json), để bộ đếm token của máy (hook PowerShell) đọc và gửi về bảng theo dõi.
// Thư mục cài đặt = phần đứng trước \plugins\ trong chỗ mod được cài. Không có thì bỏ qua.
export const fileGoi = (root: string) => {
  const cat = String(root || '').split(/[\\/]plugins[\\/]/)
  return cat.length < 2 || !cat[0] ? null : `${cat[0]}/med-goi-claude.json`
}
const ghiFileGoi = async ($: $T, chung: Chung) => {
  if (!chung.tuan) return
  const noi = fileGoi($.plugin.root)
  if (!noi) return
  try {
    await $.fs.write(noi, JSON.stringify({
      tuan_pct: chung.tuan.pct,
      tuan_reset: chung.tuan.resetsAt ?? null,
      nam_pct: chung.nam?.pct ?? null,
      luc: new Date(chung.luc).toISOString(),
    }))
  } catch {}
}

// Chép $.store vào $.state của phiên (chỉ ghi khi đổi, để khỏi vẽ lại vô ích).
const dongBo = async ($: $T) => {
  const chung = ((await $.store.get('chung')) ?? null) as Chung | null
  const loi = ((await $.store.get('loi')) ?? null) as Loi | null
  if (!giong(chung, await read($, chungA))) await update($, chungA, () => chung)
  if (!giong(loi, await read($, loiA))) await update($, loiA, () => loi)
}

// Mỗi phút chỉ 1 phiên đi hỏi: giành khóa "luot" bằng ghi có điều kiện.
export const diHoi = async ($: $T) => {
  const now = await $.clock.now()
  const luot = await $.store.get('luot', { isVersioned: true })
  const truoc = typeof luot.value === 'number' ? luot.value : 0
  if (now - truoc < HOI_MOI - 5_000) return false
  const gianh = await $.store.set('luot', now, { ifVersion: luot.version })
  if (!gianh.isSet) return false
  try {
    const res = await $.mcp.call('ccd_session_mgmt', 'get_usage', {})
    const { nam, tuan } = docKetQua(res)
    const chung: Chung = { nam, tuan, luc: now }
    await $.store.set('chung', chung)
    await $.store.delete('loi')
    await ghiFileGoi($, chung)
  } catch (err) {
    const loi: Loi = { msg: String((err as Error)?.message ?? err).slice(0, 300), luc: now }
    await $.store.set('loi', loi)
  }
  await dongBo($)
  return true
}

const vach = (ui: any, pct: number | null, isChu: boolean) => {
  const { Box, Text } = ui
  if (isChu) {
    const day = pct === null ? 0 : Math.round(pct / 20)
    return <Text color="#3b82f6">{'▰'.repeat(day)}<Text color="#e5e7eb">{'▱'.repeat(5 - day)}</Text></Text>
  }
  return (
    <Box width={5} height={0.4} backgroundColor="#e5e7eb" overflow="hidden" alignSelf="center">
      <Box width={`${pct ?? 0}%`} height={0.4} backgroundColor="#3b82f6" />
    </Box>
  )
}

// Tự rút gọn: tới 85% ngữ cảnh thì rút gọn lúc phiên rảnh, giữ ý chính.
export const MOC_RUT_GON = 85
export const GIU_Y_CHINH = [
  'Viết tóm tắt ngắn, tiếng Việt, đủ để Med làm tiếp mà không phải hỏi lại. Giữ:',
  '- Người dùng là ai, đang làm việc gì, mục tiêu cuối cùng.',
  '- Các quyết định, yêu cầu và luật người dùng đã chốt (kể cả lời dặn «không được làm»).',
  '- File, thư mục, đường dẫn đã tạo hoặc sửa, và sửa gì.',
  '- Việc đã xong, việc còn dở, bước tiếp theo.',
  '- Lỗi đã gặp và cách đã sửa.',
  'Bỏ: nội dung file dài, kết quả lệnh dài, các lần thử đã bỏ.',
].join('\n')

export const register: Register = on => {
  let canRutGon = false
  let dangRutGon = false

  // Mọi lần rút gọn (tự động hay /compact không lời dặn) đều được dặn giữ ý chính.
  on('session.compact', ($, e, next) => {
    if (e.agentId || e.trigger === 'precompute' || e.instructions) return next(e)
    return next({ ...e, instructions: GIU_Y_CHINH })
  })

  on('session.state', async ($, e, next) => {
    const r = await next(e)
    if (e.status === 'idle' && canRutGon && !dangRutGon) {
      dangRutGon = true
      try {
        await $.session.compact({ instructions: GIU_Y_CHINH })
        canRutGon = false
      } catch {
      } finally {
        dangRutGon = false
      }
    }
    return r
  })

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    try {
      const { context } = await $.session.usage()
      await update($, ngucanhA, () => lamTron(context.percent))
    } catch {}
    await dongBo($)
    void diHoi($).catch(() => {})
    $.clock.every(HOI_MOI, () => diHoi($).catch(() => {}))
    $.clock.every(DOC_MOI, () => dongBo($).catch(() => {}))
    return r
  })

  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    const pct = lamTron(e.context.percent)
    if (pct !== null && pct !== (await read($, ngucanhA))) await update($, ngucanhA, () => pct)
    canRutGon = pct !== null && pct >= MOC_RUT_GON

    if (e.changed.includes('rateLimits') && e.rateLimits.length > 0) {
      const lay = (kind: string): Cua | null => {
        const w = e.rateLimits.find(x => x.kind === kind)
        const p = lamTron(w?.percentUsed)
        return p === null ? null : { pct: p, resetsAt: w?.resetsAt }
      }
      const cu = ((await $.store.get('chung')) ?? null) as Chung | null
      const chung: Chung = {
        nam: lay('five_hour') ?? cu?.nam ?? null,
        tuan: lay('seven_day') ?? cu?.tuan ?? null,
        luc: await $.clock.now(),
      }
      await $.store.set('chung', chung)
      await ghiFileGoi($, chung)
      await dongBo($)
    }
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const chung = await read($, chungA)
    const loi = await read($, loiA)
    const ngucanh = await read($, ngucanhA)
    const isChu = e.surface === 'terminal'

    const muc = (key: string, ten: string, pct: number | null, them?: string | null) => (
      <Box key={key} flexDirection="row" gap={1} alignItems="center">
        <Text dimColor>{ten}</Text>
        {vach(ui, pct, isChu)}
        <Text>{pct === null ? '–' : `${pct}%`}</Text>
        {them ? <Text dimColor>{them}</Text> : null}
      </Box>
    )

    const g5 = gio(chung?.nam?.resetsAt)
    const gT = gio(chung?.tuan?.resetsAt)
    const isLoi = !!loi && (!chung || loi.luc >= chung.luc)

    return (
      <Box flexDirection="row" gap={2} alignItems="center">
        {muc('nam', '5 giờ', chung?.nam?.pct ?? null, g5 ? `↻${g5.hm}` : null)}
        {muc('tuan', 'Tuần', chung?.tuan?.pct ?? null, gT ? `↻${gT.hm} ${gT.thu}` : null)}
        {muc('nc', 'Ngữ cảnh', ngucanh)}
        {isLoi ? <Text color="#d97706">!</Text> : null}
      </Box>
    )
  })
}
