// The pipeline output side's card in the memory view: the job queue and absolute word numbers.
import type { Snapshot } from '../../../sim/engine'
import { b4, Bytes, Section, Sig } from '../../../views/MemParts'

export function OutputUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, os = snap.st.os
  return (
    <>
      <Section title="The job queue (from the controller)">
        <Sig name="q_count" v={os.q_count} note="jobs waiting to be sent" />
        <Sig name="e0_end" v={os.q_count ? os.e0_end : '–'} note="where the job being sent ends" />
        <Sig name="e1_end" v={os.q_count > 1 ? os.e1_end : '–'} note="the next job's end" />
        <Sig name="done" v={os.done} note="a job's last word was taken" />
      </Section>
      <Section title="Start a read">
        <Sig name="words_ready" v={g.words_ready} note="from the writer (absolute)" />
        <Sig name="next_word" v={os.next_word} note={`slot ${os.next_word & 255}`} /><Sig name="port_taken" v={g.os_port_taken} note="weight feeder on this bank" />
        <Sig name="rd_en" v={g.os_rd_en} />{g.os_rd_en ? <Sig name="rd_bank, rd_addr" v={`${g.os_rd_bank}, ${g.os_rd_addr}`} /> : null}
        <Sig name="in_flight" v={os.in_flight} note="arrives next cycle" />
      </Section>
      <Section title="Focus: the output register" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">The word read lands here one cycle later (a job's last word with its unused bytes cleared) and waits until the host takes it.</p>
        <Bytes vals={b4(os.out_data)} labels={['b0', 'b1', 'b2', 'b3']} hi={os.out_valid ? [0, 1, 2, 3] : []} color="#d46ba8" dim={!os.out_valid} />
        <div className="mt-1.5"><Sig name="out_valid, out_ready" v={`${os.out_valid}, ${snap.inp.out_ready}`} /></div>
      </Section>
      <Section title="Progress"><Sig name="sent_abs" v={os.sent_abs} note="words taken, all jobs" /></Section>
    </>
  )
}
