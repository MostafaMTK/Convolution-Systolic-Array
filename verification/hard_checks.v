`timescale 1ns/1ps
// Internal checks for the base design. hard_top wraps the course testbench; the checks only watch the DUT.
// Faults a correct-looking output could hide: memory port clashes, lost writes, late weights.
module hard_checks;
  integer b, f, c0, c1, errs = 0;
  reg [7:0] a0, a1; reg bad;
  reg [1:0] p0r;
  integer seen_wait_ring = 0, seen_room = 0, seen_pend_block = 0, seen_wt_denied = 0, seen_wt_p0 = 0, seen_skid = 0;
  task fail(input [8*40-1:0] m); begin errs = errs + 1; if (errs < 20) $display("[CHK] ERROR %0t %0s", $time, m); end endtask
  always @(posedge hard_top.tb.dut.clk) if (hard_top.tb.dut.rst_n === 1'b1) begin
    for (b = 0; b < 2; b = b + 1) begin
      c0 = 0; c1 = 0;
      for (f = 0; f < 4; f = f + 1) if (hard_top.tb.dut.u_img.rd_en[f] && hard_top.tb.dut.u_img.rd_bank[f] == b) c0 = c0 + 1;
      for (f = 4; f < 8; f = f + 1) if (hard_top.tb.dut.u_img.rd_en[f] && hard_top.tb.dut.u_img.rd_bank[f] == b) c1 = c1 + 1;
      if (hard_top.tb.dut.u_img.bt_rd0_en && hard_top.tb.dut.u_img.bt_rd_bank == b) c0 = c0 + 1;
      if (hard_top.tb.dut.u_img.bt_rd1_en && hard_top.tb.dut.u_img.bt_rd_bank == b) c1 = c1 + 1;
      if (c0 > 1) fail("two reads on port 0 of one bank");
      if (c1 > 1) fail("two reads on port 1 of one bank");
      p0r[b] = hard_top.tb.dut.u_img.p0_busy[b];
    end
    if (hard_top.tb.dut.u_img.wa_en && p0r[hard_top.tb.dut.u_img.wa_bank]) fail("image write A lost: port busy");
    if (hard_top.tb.dut.u_img.wb_en && p0r[hard_top.tb.dut.u_img.wb_bank]) fail("image write B lost: port busy");
    if (hard_top.tb.dut.u_img.wa_en && hard_top.tb.dut.u_img.wb_en && hard_top.tb.dut.u_img.wa_bank == hard_top.tb.dut.u_img.wb_bank) fail("image writes A and B on one bank");
    if (hard_top.tb.dut.u_img.kw_en && (p0r != 0 || hard_top.tb.dut.u_img.wa_en || hard_top.tb.dut.u_img.wb_en)) fail("kernel write lost");
    if (hard_top.tb.dut.u_wfeed.tok_mac && hard_top.tb.dut.u_wfeed.count == 0) fail("weight queue empty at a MAC");
    if (hard_top.tb.dut.u_wfeed.tok_mac && ^hard_top.tb.dut.u_wfeed.tok_w === 1'bx) fail("weight is X at a MAC");
    if (hard_top.tb.dut.out_valid && ^hard_top.tb.dut.out_data === 1'bx) fail("out_data is X");
    // was the corner really reached?
    if (hard_top.tb.dut.u_in.load_image && !hard_top.tb.dut.u_in.image_in && !hard_top.tb.dut.u_in.ring_room) seen_wait_ring = seen_wait_ring + 1;
    if (hard_top.tb.dut.u_ctrl.load_image && hard_top.tb.dut.u_ctrl.band_start && !hard_top.tb.dut.u_ctrl.room_ok) seen_room = seen_room + 1;
    if (hard_top.tb.dut.u_in.pend_blocked) seen_pend_block = seen_pend_block + 1;
    if (hard_top.tb.dut.u_img.wt_req && !hard_top.tb.dut.u_img.wt_gnt) seen_wt_denied = seen_wt_denied + 1;
    if (hard_top.tb.dut.u_img.wt_gnt && !hard_top.tb.dut.u_img.wt_port) seen_wt_p0 = seen_wt_p0 + 1;
    if (hard_top.tb.dut.u_out.skid_valid) seen_skid = seen_skid + 1;
  end
  reg told = 0;
  always @(posedge hard_top.tb.dut.clk) if (!told && hard_top.tb.njobs > 0 && hard_top.tb.n_done == hard_top.tb.njobs) begin
    told <= 1;                                   // the testbench has finished its jobs
    $display("[CHK] errors %0d | cycles: ring full %0d, output full %0d, tail blocked %0d, weight denied %0d, weight on port 0 %0d, skid used %0d",
      errs, seen_wait_ring, seen_room, seen_pend_block, seen_wt_denied, seen_wt_p0, seen_skid);
  end
endmodule

module hard_top;
  tb_conv_accel tb ();
  hard_checks   chk ();
endmodule
