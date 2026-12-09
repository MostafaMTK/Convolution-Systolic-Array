// What the pipeline design's wires mean. Wires shared with the base design keep its text.
import { meaning as baseMeaning } from '../base/signals'

const S: Record<string, string> = {
  ready: 'The LOAD stage is free: a new job can be accepted, even while earlier jobs still compute or stream out.',
  done: 'A one-cycle pulse after the last output word of a job was taken (the jobs finish in order).',
  state: 'The combined phase of the three stages: IDLE, LOAD, COMPUTE, COMPUTE+LOAD (two jobs overlap), FLUSH or DRAIN (only output left).',
  job_accept: 'High on the edge where a job is accepted by the LOAD stage. Clears the input side\'s counters.',
  load_kernel: 'The LOAD stage is in KERNEL: input words are kernel weights of the job being loaded.',
  load_image: 'The LOAD stage is in IMAGE: input words are image pixels of the job being loaded.',
  l_n: 'N of the job being loaded.',
  l_kernel_words: 'Kernel words of the job being loaded: ceil(K² / 4).',
  l_image_words: 'Image words of the job being loaded: ceil(N² / 4).',
  l_slot: 'Kernel slot of the job being loaded (jobs alternate 0, 1, 0, ...).',
  c_slot: 'Kernel slot of the computing job: the weight feeder reads there.',
  img_free_all: 'COMPUTE is idle, so no job reads the image RAM: every row may be written.',
  img_rel_row: 'Rows of the image RAM below this one are no longer needed by the computing job.',
  img_busy: 'Pixel feeders 0 to 3 read port 0 of this bank (bit b) this cycle: no image write may use it.',
  n: 'N of the computing job (its own copy, c_n).',
  k: 'K of the computing job (c_k).',
  wout: 'Wout = N - K + 1 of the computing job.',
  total_words: 'Output words of the computing job: ceil(Wout² / 4).',
  tile_wout: 'Wout of the job the arriving tile belongs to.',
  tile_total: 'Word count of that job.',
  tile_base: 'First absolute output word of that job.',
  tile_scale: 'M of that job: the rescalers use the tile\'s own rule.',
  tile_shift: 's of that job.',
  q_push: 'A job enters COMPUTE: it is added to the output queue.',
  q_end: 'The absolute word where that job\'s output ends (exclusive).',
  q_last_bytes: 'Wout² mod 4 of that job: how many bytes its last word really holds (0 = 4).',
  sent_abs: 'Output words taken by the host since reset (absolute, all jobs).',
  words_ready: 'Absolute word number below which every output word is complete and may be sent.',
  k_wr_addr: 'Address of the kernel word: 128 + 32 × slot + word / 2.',
  wt_rd_addr: 'Address of the kernel word: 128 + 32 × slot + word / 2.',
  k_bank0_busy: 'The output writer writes bank 0 this cycle, so a kernel word for bank 0 must wait.',
  k_bank1_busy: 'The output writer writes bank 1 this cycle.',
  take: 'The waiting job moves from LOAD to COMPUTE on this edge.',
  fstate: 'LOAD stage: IDLE, KERNEL, IMAGE or WAIT (loaded, waiting for COMPUTE).',
  cstate: 'COMPUTE stage: IDLE, RUN or FLUSH (16 cycles after the last command).',
  o_count: 'Jobs in the output queue (0 to 2).',
}

export function meaning(name: string): string | undefined {
  return S[name] ?? baseMeaning(name)
}
