// The ws-optimized design's unit cards in the memory view (pixel feeders, weight and psum
// feeders, output writer, output side), with the registers of its own RTL.
import type { Snapshot } from '../../../sim/engine'
import type { Packer } from '../state'
import { b4, Bytes, mask4, Section, Sig } from '../../../views/MemParts'

const FEEDER_COLORS = ['#45c4e6', '#7dd3fc', '#38bdf8', '#22d3ee', '#a5f3fc', '#67e8f9', '#0ea5e9', '#06b6d4']

export function FeederUnit({ snap, feeder }: { snap: Snapshot; feeder: number | null }) {
  const g = snap.sig, fd = snap.st.fd
  const fs = feeder === null ? [0, 1, 2, 3, 4, 5, 6, 7] : [feeder]
  const headA = (f: number) => (f === 0 ? 8 : f === 4 ? 9 : -1)
  return (
    <>
      <p className="mt-2 text-[11px] leading-snug text-sub-300">Each feeder serves two output rows at once (streams <b className="text-sub-100">A</b> and <b className="text-sub-100">B</b>). Feeder i reads stream B at phase i of every 8 cycles, all through port 1. Stream B of row i is stream A of row i + 1, so only a chain head (feeder 0, and feeder 4 for K ≤ 4) reads stream A; the others copy the <b className="text-sub-100">cur_b</b> word of the feeder above.</p>
      <Section title="Reads, per feeder" focus>
        <table className="w-full font-mono text-[10.5px] text-sub-300">
          <thead><tr className="text-sub-500"><th className="text-left">f</th><th>phase</th><th>read</th><th>image rows</th><th>bank @ addr</th><th>pixel</th></tr></thead>
          <tbody>
            {fs.map((f) => {
              const a = headA(f), ra = a >= 0 && g.px_rd_en[a]
              return (
                <tr key={f} className={g.px_rd_en[f] ? 'text-sub-100' : ''}>
                  <td style={{ color: FEEDER_COLORS[f] }}>f{f}</td>
                  <td className="text-center">{g.fd_active[f] ? fd.tc[f] & 7 : '–'}</td>
                  <td className="text-center">{g.px_rd_en[f] ? (ra ? 'A + B' : 'B') : '–'}</td>
                  <td className="text-center">{g.px_rd_en[f] ? `${ra ? `${g.fd_row_a[f]}, ` : ''}${g.fd_row_b[f]} (word ${g.fd_word[f]})` : '–'}</td>
                  <td className="text-center">{g.px_rd_en[f] ? `${ra ? `b${g.px_rd_bank[a]} @${g.px_rd_addr[a]}, ` : ''}b${g.px_rd_bank[f]} @${g.px_rd_addr[f]}` : '–'}</td>
                  <td className="text-center text-dp">{g.feeder_px[f]}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Section>
      {feeder !== null && (
        <Section title={`Focus: feeder ${feeder}'s word buffers`} focus>
          <div className="flex flex-col gap-1.5">
            {(['cur_a', 'nxt_a', 'cur_b', 'nxt_b'] as const).map((r) => (
              <div key={r} className="flex items-center gap-2"><span className="w-12 font-mono text-[11px] text-sub-400">{r}</span>
                <Bytes vals={b4((fd[r] as Uint32Array)[feeder])} color="#e7a83c" /></div>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-sub-300">{g.fd_head[feeder] ? 'Head of a chain: it reads stream A itself (nxt_a).' : `Stream A comes from feeder ${feeder - 1}'s cur_b (nxt_a is not used).`} Pixel {g.feeder_px[feeder]} enters array row {feeder} at position 7.</p>
        </Section>
      )}
      <Section title="The segment (from the controller, passed down the chain)">
        <Sig name="fd_start" v={g.fd_start} /><Sig name="fd_ra, fd_v0w" v={`${g.fd_ra}, ${g.fd_v0w}`} note="image row of stream A, first word" />
        <Sig name="rows_done" v={g.rows_done} note="image rows already in the ring" />
      </Section>
    </>
  )
}

export function WeightUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, wf = snap.st.wf, c = snap.st.ctrl
  return (
    <>
      <Section title="Weight feeder: the chunk to load">
        <Sig name="wl_start, wl_ci" v={`${g.wl_start}, ${g.wl_ci}`} note="load kernel chunk ci" /><Sig name="busy" v={g.wl_busy} />
        <Sig name="u0, v0w" v={`${wf.u0}, ${wf.v0w}`} note="first row, first word of the chunk" /><Sig name="rd_n" v={wf.rd_n} note="reads done (16 = all)" />
      </Section>
      <Section title="Read request (image RAM port 0, after a row-tail write)">
        <Sig name="want" v={g.wt_want} /><Sig name="rd_en" v={g.wt_rd_en} note={g.wt_want && !g.wt_rd_en ? 'the input side writes a row tail into this bank' : undefined} />
        {g.wt_rd_en ? <Sig name="rd_bank, rd_addr" v={`${g.wt_rd_bank}, ${g.wt_rd_addr}`} /> : null}
      </Section>
      <Section title="Focus: the word read, outside weights cleared" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">The word comes back registered, two cycles after the read ({wf.s2_v ? 'this cycle' : 'not this cycle'}); weights outside the K × K kernel are set to 0. Two word buffers (b0, b1) give one weight per cycle (lane {wf.lane}).</p>
        <Bytes vals={b4(g.wt_masked)} labels={['v0', 'v1', 'v2', 'v3']} hi={wf.s2_v ? [0, 1, 2, 3] : []} color="#a78bfa" dim={!wf.s2_v} />
        <div className="mt-1.5 grid grid-cols-2 gap-x-3"><Sig name="cnt" v={wf.cnt} note="words buffered" /><Sig name="push, pop" v={`${g.wt_push}, ${g.wt_pop}`} /></div>
      </Section>
      <Section title="Output: the token into the snake">
        <Sig name="tok_v" v={g.tok_v} /><Sig name="tok_w" v={g.tok_w} note="no tag: the first PE with a free shadow register keeps it" />
      </Section>
      <Section title="Psum feeder: parked psums back into the snake" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">For K &gt; 8 each output pixel adds up four kernel chunks. Between chunks its psum waits in the output RAM at 128 + 64b + column and is read back here; it has port 1 first, the output side waits.</p>
        <Sig name="cmd_rd" v={c.cmd_rd} />{g.ps_rd_en ? <Sig name="rd_addr" v={g.ps_rd_addr} /> : null}
        <Sig name="p into PE 0" v={g.in_pv ? g.in_p : '–'} note={g.in_pv ? (g.in_pf ? 'final chunk' : 'more chunks follow') : undefined} />
      </Section>
    </>
  )
}

export function WriterUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, wr = snap.st.wr
  return (
    <>
      <Section title="Inputs: the end of the snake">
        <Sig name="out_sw" v={g.out_sw} note="swap bit: the next slot is slot 0 of a segment" />
        <Sig name="slot xj" v={wr.xj === 255 ? '–' : wr.xj} note={wr.xj === 255 ? 'no segment leaving' : `rows from ${wr.xr}${g.big ? `, chunk ${wr.xci}` : ''}: stream ${wr.xj & 1 ? 'B' : 'A'}, column ${g.xm}`} />
        <Sig name="pv1, pf1" v={`${g.pv1}, ${g.pf1}`} note="a real psum, and whether it is final (worked out here, not carried)" />
        <Sig name="ps_wr" v={g.ps_wr} note="not final: park it at 128 + 64b + column" />
        <Sig name="rescaled pixels" v={`${g.rv0 ? g.rp0 : '–'}, ${g.rv1 ? g.rp1 : '–'}`} note="exits 0, 1" />
      </Section>
      <Section title="Focus: the four packers" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">Each packer collects 4 pixels of one output row into a word; a finished word waits (pnd) for the one write channel. The oldest pending word goes first.</p>
        <table className="w-full font-mono text-[10.5px] text-sub-300">
          <thead><tr className="text-sub-500"><th className="text-left">k</th><th>q</th><th>col</th><th>pending word</th><th>mask</th><th>age</th><th>granted</th></tr></thead>
          <tbody>
            {wr.pk.map((p: Packer, k: number) => (
              <tr key={k} className={(g.grant >> k) & 1 ? 'text-sub-100' : ''}>
                <td>{k}</td><td className="text-center">{p.q}</td><td className="text-center">{p.mw}</td>
                <td className="text-center">{p.pnd_v ? `w${p.pnd_w}` : '–'}</td>
                <td className="text-center">{p.pnd_v ? mask4(p.pnd_m) : '–'}</td>
                <td className="text-center">{p.pnd_v ? wr.age[k] : '–'}</td>
                <td className="text-center">{(g.grant >> k) & 1 ? 'yes' : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Output to the output RAM (port 0)">
        <Sig name="c_en" v={g.c_en} />{g.c_en ? <Sig name="  addr, mask" v={`${g.c_addr}, ${mask4(g.c_mask)}`} /> : null}
        <Sig name="words_ready" v={g.words_ready} note="to the output side" />
      </Section>
    </>
  )
}

export function OutputUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, os = snap.st.os
  return (
    <>
      <Section title="Read the next complete word (port 1)" focus>
        <Sig name="next_word" v={os.next_word} /><Sig name="words_ready" v={g.words_ready} />
        <Sig name="occupied" v={g.occupied} note="out_data + skid + read in flight − leaving now" />
        <Sig name="port_busy" v={g.port_busy} note={g.port_busy ? 'the psum feeder reads port 1' : undefined} />
        <Sig name="rd_en" v={g.os_rd_en} />{g.os_rd_en ? <Sig name="rd_addr" v={g.os_rd_addr} /> : null}
      </Section>
      <Section title="Two slots: out_data and the skid register">
        <Sig name="out_valid, out_data" v={`${os.out_valid}, ${os.out_valid ? (os.out_data >>> 0).toString(16).padStart(8, '0') : '–'}`} />
        <Sig name="skid_valid" v={os.skid_valid} note={os.skid_valid ? 'a word waits behind out_data' : undefined} />
        <Sig name="words_sent" v={`${g.words_sent}/${g.total_words}`} />
      </Section>
    </>
  )
}
