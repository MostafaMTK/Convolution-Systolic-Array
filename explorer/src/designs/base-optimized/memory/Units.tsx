// The base-optimized design's unit cards in the memory view (feeders with the bottom feeder,
// the weight port arbitration, the row-slot writer and the packing output side).
import type { Snapshot } from '../../../sim/engine'
import { b4, Bytes, mask4, Section, Sig } from '../../../views/MemParts'

const FEEDER_COLORS = ['#45c4e6', '#7dd3fc', '#38bdf8', '#22d3ee', '#a5f3fc', '#67e8f9', '#0ea5e9', '#06b6d4']

export function FeederUnit({ snap, feeder }: { snap: Snapshot; feeder: number | null }) {
  const g = snap.sig, st = snap.st.fd, bt = snap.st.bt
  const fs = feeder === null ? [0, 1, 2, 3, 4, 5, 6, 7] : [feeder]
  return (
    <>
      <p className="mt-2 text-[11px] leading-snug text-sub-300">Three stages per feeder: <b className="text-sub-100">S0</b> reads on lane 0 (row slot, word C/4), <b className="text-sub-100">S1</b> catches the word, <b className="text-sub-100">S2</b> picks the lane's byte. The <b className="text-sub-100">bottom feeder</b> reads row 8 of the window, so the array slides down without re-reading 8 rows.</p>
      <Section title="S0 → S1 → S2, per feeder" focus>
        <table className="w-full font-mono text-[10.5px] text-sub-300">
          <thead><tr className="text-sub-500"><th className="text-left">f</th><th>slot</th><th>lane</th><th>S0 read</th><th>S1</th><th>word_q (S2)</th><th>out</th></tr></thead>
          <tbody>
            {fs.map((f) => (
              <tr key={f} className={g.fd_cmd_shift[f] ? 'text-sub-100' : ''}>
                <td style={{ color: FEEDER_COLORS[f] }}>f{f}</td>
                <td className="text-center">{g.fd_cmd_shift[f] ? g.fd_slot[f] : '–'}</td>
                <td className="text-center">{g.fd_cmd_shift[f] ? g.fd_lane[f] : '–'}</td>
                <td className="text-center">{g.px_rd_en[f] ? `b${g.px_rd_bank[f]} @${g.px_rd_addr[f]}` : '–'}</td>
                <td className="text-center">{st.s1_read[f] ? 'catch' : '–'}</td>
                <td className="text-center">{b4(st.word_q[f]).map((v, k) => <span key={k} className={k === st.s2_lane[f] ? 'text-ctl' : ''}>{v}{k < 3 ? ' ' : ''}</span>)}</td>
                <td className="text-center text-dp">{g.feeder_px[f]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="The bottom feeder (row 8 of the window)" focus>
        <Sig name="small_k" v={g.small_k} note="K ≤ 4: one word is enough" />
        <Sig name="rd0_en (port 0)" v={g.bt_rd0_en} note={g.bt_rd0_en ? `bank ${g.bt_rd_bank} @${g.bt_rd0_addr}` : undefined} />
        <Sig name="rd1_en (port 1)" v={g.bt_rd1_en} note={g.bt_rd1_en ? `bank ${g.bt_rd_bank} @${g.bt_rd1_addr}` : undefined} />
        <div className="mt-1.5 flex items-center gap-2"><span className="w-10 font-mono text-[11px] text-sub-400">lo_q</span><Bytes vals={b4(bt.lo_q)} color="#45c4e6" /></div>
        <div className="mt-1 flex items-center gap-2"><span className="w-10 font-mono text-[11px] text-sub-400">hi_q</span><Bytes vals={b4(bt.hi_q)} color="#45c4e6" /></div>
      </Section>
      <Section title="Command (from the controller)">
        <Sig name="cmd_shift, cmd_bot, cmd_cap" v={`${snap.st.ctrl.cmd_shift}, ${snap.st.ctrl.cmd_bot}, ${snap.st.ctrl.cmd_cap}`} />
        <Sig name="cmd_slot, cmd_col" v={snap.st.ctrl.cmd_shift ? `${snap.st.ctrl.cmd_slot}, ${snap.st.ctrl.cmd_col}` : '–'} note="ring slot of the window's first row" />
      </Section>
    </>
  )
}

export function WeightUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, wf = snap.st.wf
  return (
    <>
      <Section title="Request: keep two kernel words ahead">
        <Sig name="count, in_flight" v={`${wf.count}, ${wf.in_flight}`} note="words buffered, read in flight" />
        <Sig name="wt_req" v={g.wt_req} note="at most one word after this pop" /><Sig name="fetch" v={wf.fetch} note={`next kernel word, address ${192 + wf.fetch}`} />
      </Section>
      <Section title="Focus: the first free port" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">The kernel is in both banks of the image RAM, so the read takes the first port the feeders leave free: bank 0 port 1, bank 1 port 1, bank 0 port 0, bank 1 port 0.</p>
        <Sig name="p1_rd, p0_rd" v={`${mask4(g.p1_rd).slice(0, 2)}, ${mask4(g.p0_rd).slice(0, 2)}`} note="banks read by the feeders" />
        <Sig name="wt_gnt" v={g.wt_gnt} />{g.wt_gnt ? <Sig name="bank, port" v={`${g.wt_bank}, ${g.wt_port}`} /> : null}
      </Section>
      <Section title="The head word and the lane">
        <Bytes vals={b4(wf.head)} labels={['lane 0', 'lane 1', 'lane 2', 'lane 3']} hi={[wf.s2_lane]} color="#a78bfa" />
      </Section>
      <Section title="Output: the token for the top row">
        <Sig name="tok_w" v={g.tok_w} /><Sig name="tok_shift, tok_mac" v={`${g.tok_shift}, ${g.tok_mac}`} /><Sig name="tok_load, tok_cap" v={`${g.tok_load}, ${g.tok_cap}`} />
      </Section>
    </>
  )
}

export function WriterUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, wr = snap.st.wr
  return (
    <>
      <Section title="Inputs: a tile row from the rescalers">
        <Sig name="row_valid" v={g.row_valid} /><Sig name="tile r0, c0" v={`${wr.tile_r0}, ${wr.tile_c0}`} /><Sig name="row r" v={g.wr_r} note={`slot ${g.wr_r & 15}`} />
        <div className="mt-1 flex items-center gap-1"><span className="mr-1 font-mono text-[11px] text-sub-400">row_pixels</span>
          <Bytes vals={Array.from(g.row_pixels as ArrayLike<number>).map((v) => (g.row_valid ? v : null))} hi={g.row_valid ? [0, 1, 2, 3, 4, 5, 6, 7].filter((j) => (g.wr_col_ok >> j) & 1) : []} color="#5fcf8c" /></div>
      </Section>
      <Section title="Focus: one write port is enough" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">Row r lives in slot r mod 16, word-aligned: the 8 pixels of a tile row are exactly 2 words. The first is written now, the second waits one cycle (pend).</p>
        <Sig name="pend_en" v={wr.pend_en} />{wr.pend_en ? <Sig name="pend addr, mask" v={`${wr.pend_addr}, ${mask4(wr.pend_mask)}`} /> : null}
      </Section>
      <Section title="Output to the output RAM (port 0)">
        <Sig name="wr_en" v={g.wr_en} />{g.wr_en ? <Sig name="  addr, mask" v={`${g.wr_addr}, ${mask4(g.wr_mask)}`} /> : null}
        <Sig name="rows_ready" v={g.rows_ready} note="complete rows, to the output side" />
      </Section>
    </>
  )
}

export function OutputUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, os = snap.st.os
  return (
    <>
      <Section title="Read the rows in order">
        <Sig name="rows_ready" v={g.rows_ready} note="from the writer" /><Sig name="rows_read, rd_w" v={`${os.rows_read}, ${os.rd_w}`} note="row, word of the row" />
        <Sig name="room" v={g.os_room} note="fewer than 2 words held" />
        <Sig name="rd_en" v={g.os_rd_en} />{g.os_rd_en ? <Sig name="rd_addr" v={g.os_rd_addr} /> : null}
      </Section>
      <Section title="Focus: packing rows into one stream" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">A row's last word may hold fewer than 4 pixels; the next row's pixels are shifted in behind them (h bytes held), so the host gets a continuous stream.</p>
        <Sig name="h" v={os.h} note="bytes held" />
        <Bytes vals={[0, 1, 2].map((k) => (k < os.h ? b4(os.hold)[k] : null))} labels={['hold[0]', 'hold[1]', 'hold[2]']} hi={[0, 1, 2].filter((k) => k < os.h)} color="#a78bfa" />
      </Section>
      <Section title="The output register and the skid">
        <Bytes vals={b4(g.out_data)} labels={['b0', 'b1', 'b2', 'b3']} hi={g.out_valid ? [0, 1, 2, 3] : []} color="#d46ba8" dim={!g.out_valid} />
        <div className="mt-1.5"><Sig name="out_valid, out_ready" v={`${g.out_valid}, ${snap.inp.out_ready}`} /><Sig name="skid_valid" v={os.skid_valid} note="a word parked behind the register" /></div>
      </Section>
      <Section title="Progress"><Sig name="words_sent" v={g.words_sent} /><Sig name="all_sent" v={g.all_sent} /></Section>
    </>
  )
}
