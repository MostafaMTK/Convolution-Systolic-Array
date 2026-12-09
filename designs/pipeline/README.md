# Pipeline design

The base datapath with overlapped jobs: the configuration is copied per stage, the kernel has two slots, image rows are released as soon as no tile needs them, and the output side keeps a queue of jobs. So the next job's kernel and image load while the current job computes and drains.
