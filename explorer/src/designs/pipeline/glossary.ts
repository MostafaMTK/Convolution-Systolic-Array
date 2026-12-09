// Terms the pipeline explanations use (the base terms plus the overlap ones).
import { GLOSSARY as BASE } from '../base/glossary'

export const GLOSSARY: Record<string, { term: string; def: string }> = {
  ...BASE,
  stage: { term: 'job stage', def: 'One part of a job\'s life: LOAD (kernel and image in), COMPUTE (the array works), OUTPUT (words out). Each stage can hold a different job at the same time.' },
  overlap: { term: 'overlapped jobs', def: 'Job n+1 loads while job n computes, and job n streams out while job n+1 computes. The array no longer waits for the host between jobs.' },
  slot: { term: 'kernel slot', def: 'Room for one kernel in the output RAM. There are two, used by jobs in turn, so the next kernel never overwrites the one in use.' },
  ring: { term: 'output ring', def: 'The 256-word circular output buffer shared by every job. Words have absolute numbers; job n+1\'s words follow job n\'s.' },
  release: { term: 'row release', def: 'When the computing job starts a band, the image rows above it are no longer needed: 16 cycles later the next image may overwrite them.' },
}
