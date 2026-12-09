// The weight-stationary design's unit cards in the memory view (pixel feeders, weight and
// psum feeders, output writer), with the registers of its own RTL.
import type { Snapshot } from '../../../sim/engine'
import type { Packer } from '../state'
import { b4, Bytes, mask4, Section, Sig } from '../../../views/MemParts'

const FEEDER_COLORS = ['#45c4e6', '#7dd3fc', '#38bdf8', '#22d3ee', '#a5f3fc', '#67e8f9', '#0ea5e9', '#06b6d4']

export function FeederUnit({ snap, feeder }: { snap: Snapshot; feeder: number | null }) {
  const g = snap.sig, fd = snap.st.fd
  const fs = feeder === null ? [0, 1, 2, 3, 4, 5, 6, 7] : [feeder]
  return (
    <>
      <p className="mt-2 text-[11px] leading-snug text-sub-300">Each feeder serves two output rows at once (streams <b className="text-sub-100">A</b> and <b className="text-sub-100">B</b>). It reads stream A and stream B on its own phases of an 8-cycle round, so the 4 feeders on a port never collide; the word read arrives two stages later in <b className="text-sub-100">nxt</b>, then becomes <b className="text-sub-100">cur</b>, which gives one pixel per cycle.</p>
      <Section title="Reads, per feeder" focus>
        <table className="w-full font-mono text-[10.5px] text-sub-300">
          <thead><tr className="text-sub-500"><th className="text-left">f</th><th>phase</th><th>read</th><th>image row, word</th><th>port</th><th>pixel</th></tr></thead>
          <tbody>
            {fs.map((f) => (
              <tr key={f} className={g.px_rd_en[f] ? 'text-sub-100' : ''}>
                <td style={{ color: FEEDER_COLORS[f] }}>f{f}</td>
                <td className="text-center">{g.fd_active[f] ? fd.tc[f] & 7 : '–'}</td>
                <td className="text-center">{g.px_rd_en[f] ? (g.fd_rd_b[f] ? 'B' : 'A') : '–'}</td>
                <td className="text-center">{g.px_rd_en[f] ? `${g.fd_img_row[f]}, ${g.fd_word[f]}` : '–'}</td>
                <td className="text-center">{g.px_rd_en[f] ? `p${f < 4 ? 0 : 1} b${g.px_rd_bank[f]} @${g.px_rd_addr[f]}` : '–'}</td>
                <td className="text-center text-dp">{g.feeder_px[f]}</td>
              </tr>
            ))}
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
          <p className="mt-1 text-[11px] text-sub-300">Pixel {g.feeder_px[feeder]} enters array row {feeder} at position 7.</p>
        </Section>
      )}
      <Section title="The segment (from the controller, passed down the chain)">
        <Sig name="fd_start" v={g.fd_start} /><Sig name="fd_ra, fd_v0w" v={`${g.fd_ra}, ${g.fd_v0w}`} note="image row of stream A, first word" />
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
      <Section title="Read request (port 1, after the psum feeder)">
        <Sig name="want" v={g.wt_want} /><Sig name="rd_en" v={g.wt_rd_en} note={g.wt_want && !g.wt_rd_en ? 'the psum feeder has this bank' : undefined} />
        {g.wt_rd_en ? <Sig name="rd_bank, rd_addr" v={`${g.wt_rd_bank}, ${g.wt_rd_addr}`} /> : null}
      </Section>
      <Section title="Focus: the word read, outside weights cleared" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">The word arrives the cycle after the read ({wf.s1_v ? 'this cycle' : 'not this cycle'}); weights outside the K × K kernel are set to 0. Two word buffers (b0, b1) give one weight per cycle (lane {wf.lane}).</p>
        <Bytes vals={b4(g.wt_masked)} labels={['v0', 'v1', 'v2', 'v3']} hi={wf.s1_v ? [0, 1, 2, 3] : []} color="#a78bfa" dim={!wf.s1_v} />
        <div className="mt-1.5 grid grid-cols-2 gap-x-3"><Sig name="cnt" v={wf.cnt} note="words buffered" /><Sig name="push, pop" v={`${g.wt_push}, ${g.wt_pop}`} /></div>
      </Section>
      <Section title="Output: the token into the snake">
        <Sig name="tok_v" v={g.tok_v} /><Sig name="tok_w" v={g.tok_w} /><Sig name="tok_tag" v={g.tok_tag} note="hops left: the PE where it reaches 0 keeps it" />
      </Section>
      <Section title="Psum feeder: parked psums back into the snake" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">For K &gt; 8 each output pixel adds up four kernel chunks. Between chunks its psum waits at 160 + column (stream A in bank 0, B in bank 1) and is read back here, ahead of the weight reads.</p>
        <Sig name="cmd_rd" v={c.cmd_rd} />{g.ps_rd_en ? <Sig name="rd_bank, rd_addr" v={`${g.ps_rd_bank}, ${g.ps_rd_addr}`} /> : null}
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
        <Sig name="out_pv, out_pf" v={`${g.out_pv}, ${g.out_pf}`} note="a psum, and whether it is final" />
        <Sig name="ps_wr" v={g.ps_wr} note="not final: park it at 160 + column" />{g.ps_wr ? <Sig name="column me" v={g.me} /> : null}
        <Sig name="rescaled pixels" v={`${g.rv0 ? g.rp0 : '–'}, ${g.rv1 ? g.rp1 : '–'}`} note="streams A, B" />
      </Section>
      <Section title="Focus: the four packers" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">Each packer collects 4 pixels of one output row into a word; a finished word waits (pnd) until its bank's channel is free. Bank 0 takes even words, bank 1 odd ones.</p>
        <table className="w-full font-mono text-[10.5px] text-sub-300">
          <thead><tr className="text-sub-500"><th className="text-left">k</th><th>q</th><th>col</th><th>pending word</th><th>mask</th><th>granted</th></tr></thead>
          <tbody>
            {wr.pk.map((p: Packer, k: number) => (
              <tr key={k} className={(g.grant >> k) & 1 ? 'text-sub-100' : ''}>
                <td>{k}</td><td className="text-center">{p.q}</td><td className="text-center">{p.mw}</td>
                <td className="text-center">{p.pnd_v ? `w${p.pnd_w} (bank ${p.pnd_w & 1})` : '–'}</td>
                <td className="text-center">{p.pnd_v ? mask4(p.pnd_m) : '–'}</td>
                <td className="text-center">{(g.grant >> k) & 1 ? 'yes' : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Outputs to the output RAM (port 0)">
        <Sig name="c0_en" v={g.c0_en} note="bank 0" />{g.c0_en ? <Sig name="  addr, mask" v={`${g.c0_addr}, ${mask4(g.c0_mask)}`} /> : null}
        <Sig name="c1_en" v={g.c1_en} note="bank 1" />{g.c1_en ? <Sig name="  addr, mask" v={`${g.c1_addr}, ${mask4(g.c1_mask)}`} /> : null}
        <Sig name="words_ready" v={g.words_ready} note="to the output side" />
      </Section>
    </>
  )
}
