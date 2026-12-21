# Flow-configuration optimization (14 to 20 Dec)

How the settings in `config/config.json` were found. Only the flow configuration was changed: no RTL change, no SDC
file, none of the constraint keys the FAQ forbids. The result and the reason for each setting are in section 7 of
`docs/design.md`; the overlapped version was not tuned (25 ns).

| File | Content |
|---|---|
| `plan.md` | the plan: settings tried, the acceptance rule (time × area × energy, clean flow, gate-level simulation passes), the stages and their results |
| `handoff.md` | the brief written for the runs (16 Dec): grading formula, the designs and their numbers before tuning |
| `all-runs-results.tar.gz` | all 44 runs: `resolved.json`, `final/metrics.json`, logs and gate-level results. Start with `opt/results.md` inside it |
| `baseline-run/` | metrics and resolved configuration of the first 25 ns run, the reference for the −37.0 % |
| `dashboard/` | the live dashboard used during the runs (`server.py`, port 8766); it reads the run folders of the machine the runs were on, so it only shows data there |

**Outcome:** 11.5 ns clock, placement density 75 %, no output-port buffers, hold margins 0 and the other settings
listed in `docs/design.md`: time 0.152 ms, area 1.221 mm², energy 6.32 µJ, T·A·E 37.0 % below the 25 ns baseline.
