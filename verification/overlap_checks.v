// Internal checks for the OVERLAPPED version (run_hard.sh with CHECKS=overlap_checks.v): two reads on one port,
// a feeder read lost to an image write, two writes on one bank, a read and a write of the same image word in the same
// cycle (COLLISION), X on out_data. Prints "[CHK] errors N" when the testbench has finished its jobs.
`timescale 1ns/1ps
module hard_top; tb_conv_accel tb(); integer errs=0, skips=0, b,f,c0,c1; reg told=0;
`define D tb.dut
`define I tb.dut.u_img
always @(posedge `D.clk) if (`D.rst_n===1'b1) begin
  for(b=0;b<2;b=b+1) begin c0=0;c1=0;
    for(f=0;f<4;f=f+1) if(`I.rd_en[f] && `I.rd_bank[f]==b) c0=c0+1;
    for(f=4;f<8;f=f+1) if(`I.rd_en[f] && `I.rd_bank[f]==b) c1=c1+1;
    if(c0>1||c1>1) begin errs=errs+1; $display("[CHK] ERROR two reads %0t",$time); end
    if(c0>0 && ((`I.wa_en&&`I.wa_bank==b)||(`I.wb_en&&`I.wb_bank==b))) begin errs=errs+1; $display("[CHK] ERROR read lost to write %0t",$time); end
    if(`I.wa_en&&`I.wb_en&&`I.wa_bank==`I.wb_bank&&b==0) begin errs=errs+1; $display("[CHK] ERROR two writes %0t",$time); end
    if(!`I.p0_csb[b]&&!`I.p0_web[b]&&!`I.p1_csb[b]&&`I.p0_addr[9*b+:9]==`I.p1_addr[9*b+:9]) begin errs=errs+1; $display("[CHK] ERROR COLLISION %0t",$time); end
  end
  if(`D.out_valid && ^`D.out_data===1'bx) begin errs=errs+1; $display("[CHK] ERROR X out %0t",$time); end
end
always @(posedge `D.clk) if(!told && tb.njobs>0 && tb.n_done==tb.njobs) begin told<=1; $display("[CHK] errors %0d | 0, 0",errs); end
endmodule
