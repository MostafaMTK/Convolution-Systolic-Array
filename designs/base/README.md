# Base design

The team's base accelerator (identical to the root `rtl/`). An 8 × 8 output-stationary systolic array: each PE owns one output pixel of an 8 × 8 tile and adds K × K products. The job runs in phases: load the kernel, load the whole image, compute every tile, send the output.
