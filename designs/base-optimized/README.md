# Base-optimized design

The base output-stationary array, made faster and smaller (3 KB of SRAM):

* The image streams into a ring of 24 rows while the array computes; the kernel lives in the image macros (addresses 192..255).
* Each PE has a shadow pixel: during kernel row u it captures the window of row u+1 from the PE below (a bottom feeder serves row 7), so rows 1..K-1 need no refill.
* Finished sums drain up through acc itself.
* The output side packs rows into words and sends one every cycle (skid buffer).
