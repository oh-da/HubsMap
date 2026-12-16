#!/usr/bin/env python3
"""Generate hubs-data.js from the Hub-Prioritization repo output xlsx.

The dashboard (index.html + app.js) expects a global ``window.HUBS`` array of
hub objects. This script reads the "Results" sheet produced by the hub
prioritization pipeline and maps its columns onto the schema app.js consumes.

When the run's ``hub_demand_by_mode.xlsx`` sits next to it (or is passed with
``--by-mode``), each hub also gets its daily demand split by mode for the
detail drawer. Hubs are matched on ``group``; a hub whose ``TotalDemand``
differs between the two files gets no split (the files are from different runs).

Usage:
    python3 scripts/generate_hubs_data.py \
        [--xlsx data/hub_prioritization_results.xlsx] \
        [--by-mode data/hub_demand_by_mode.xlsx] \
        [--out hubs-data.js]
"""
import argparse
import json
import math
from pathlib import Path

import openpyxl

# xlsx column header  ->  hub object field expected by app.js
# (numeric/string handling is done per-field below)
ROOT = Path(__file__).resolve().parent.parent


def num(v, ndigits=None):
    """Coerce a cell to a finite float (or None), optionally rounded."""
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f):
        return None
    return round(f, ndigits) if ndigits is not None else f


def text(v):
    return None if v is None else str(v).strip()


def build_hub(row):
    """Map one spreadsheet row (dict keyed by header) to a hub object."""
    return {
        # identity & location — some hubs (e.g. ungeocoded multi-node
        # junctions) have no HubNameHE; fall back to a generic label so they
        # still render with a non-empty tooltip/title.
        "name": text(row.get("HubNameHE")) or "מתח״ם ללא שם",
        "lat": num(row.get("y")),          # y = latitude
        "lng": num(row.get("x")),          # x = longitude
        # classification / grouping
        "type": text(row.get("HubTypeHE")),       # ארצי / מטרופוליני / עירוני / Not Hub
        "metro": text(row.get("Metro")),          # תל אביב / חיפה / ירושלים / באר שבע / צפון
        "ring": text(row.get("LocationForChart")),  # גלעין / טבעת / חוץ
        # ranking & demand
        "rank": int(row["Overall_Rank"]) if row.get("Overall_Rank") is not None else None,
        "demand": num(row.get("TotalDemand"), 2),
        # multi-criteria priority score that drives Overall_Rank (higher = better)
        "score": num(row.get("Average_Simulated_Score"), 3),
        "logDemand": num(row.get("LogDemand"), 4),
        # modes & lines
        "numModes": int(row["Num_Modes"]) if row.get("Num_Modes") is not None else 0,
        "modes": text(row.get("Modes_ForPlot")) or "",
        # comma-separated Hebrew line names (older exports called this "LineNamesHE")
        "lines": text(row.get("Line_Names_forPlot") or row.get("LineNamesHE")) or "",
        # catchment population / employment (1.5 km total)
        "pop": num(row.get("TotalPop_2050"), 2),
        "emp": num(row.get("TotalEmp_2050"), 2),
        # catchment by ring (population)
        "pop_0_500": num(row.get("pop_0_500"), 2),
        "pop_500_1000": num(row.get("pop_500_1000"), 2),
        "pop_1000_1500": num(row.get("pop_1000_1500"), 2),
        # catchment by ring (employment)
        "emp_0_500": num(row.get("emp_0_500"), 2),
        "emp_500_1000": num(row.get("emp_500_1000"), 2),
        "emp_1000_1500": num(row.get("emp_1000_1500"), 2),
    }


def attach_by_mode(hub, row, by_mode, stats):
    """Add demandByMode / demandShared / demandOverride to a hub, matched on ``group``."""
    group = row.get("group")
    entry = by_mode.get(int(group)) if group is not None else None
    if entry is None:
        stats["missing"] += 1
        return
    if abs(entry["total"] - (hub["demand"] or 0.0)) > 1:
        stats["mismatched"].append(int(group))
        return
    hub["demandByMode"] = entry["parts"]
    hub["demandShared"] = entry["shared"]
    hub["demandOverride"] = entry["override"]
    stats["matched"] += 1


def load_by_mode(path):
    """Read hub_demand_by_mode.xlsx -> {group: {total, parts, shared, override}}.

    ``parts`` is a list of {"mode": Hebrew mode name, "demand": passengers} taken from
    the ``ByMode_Long`` sheet; ``shared`` (demand at nodes served by several modes) and
    ``override`` (a manual demand correction) come from the ``ByMode`` sheet.
    """
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    for sheet in ("ByMode", "ByMode_Long"):
        if sheet not in wb.sheetnames:
            raise SystemExit(f"{path}: sheet {sheet!r} not found (sheets: {wb.sheetnames})")

    def rows(sheet):
        it = wb[sheet].iter_rows(values_only=True)
        headers = next(it)
        return [dict(zip(headers, r)) for r in it]

    out = {}
    for r in rows("ByMode"):
        if r.get("group") is None:
            continue
        out[int(r["group"])] = {
            "total": num(r.get("TotalDemand")) or 0.0,
            "parts": [],
            "shared": round(num(r.get("Demand_SharedNodes")) or 0.0),
            "override": bool(r.get("ManualOverride")),
        }
    for r in rows("ByMode_Long"):
        g = r.get("group")
        if g is None or int(g) not in out:
            continue
        out[int(g)]["parts"].append({
            "mode": text(r.get("ModeHE")) or text(r.get("Mode")),
            "demand": round(num(r.get("Demand")) or 0.0),
        })
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--xlsx", default=str(ROOT / "data" / "hub_prioritization_results.xlsx"))
    ap.add_argument("--out", default=str(ROOT / "hubs-data.js"))
    ap.add_argument("--sheet", default="hub_prioritization_results")
    ap.add_argument("--by-mode", default=None,
                    help="hub_demand_by_mode.xlsx of the same run (default: next to --xlsx, if present)")
    args = ap.parse_args()

    by_mode_path = Path(args.by_mode) if args.by_mode else Path(args.xlsx).with_name("hub_demand_by_mode.xlsx")
    if args.by_mode and not by_mode_path.exists():
        raise SystemExit(f"--by-mode file not found: {by_mode_path}")
    by_mode = load_by_mode(by_mode_path) if by_mode_path.exists() else None

    wb = openpyxl.load_workbook(args.xlsx, data_only=True)
    # Tolerate exports that name the sheet differently (older files used
    # "Results"). Fall back to the only/active sheet when the requested name
    # isn't present so a renamed sheet doesn't break generation.
    if args.sheet in wb.sheetnames:
        ws = wb[args.sheet]
    elif len(wb.sheetnames) == 1:
        ws = wb[wb.sheetnames[0]]
    else:
        raise SystemExit(
            f"Sheet {args.sheet!r} not found. Available sheets: {wb.sheetnames}. "
            "Pass --sheet to pick one."
        )

    headers = [c.value for c in ws[1]]
    hubs = []
    stats = {"matched": 0, "mismatched": [], "missing": 0}
    for r in ws.iter_rows(min_row=2, values_only=True):
        row = dict(zip(headers, r))
        hub = build_hub(row)
        # skip only rows that can't be placed on the map (no usable
        # coordinates); a missing HubNameHE is fine — it gets a fallback name.
        if hub["lat"] is None or hub["lng"] is None:
            continue
        if by_mode is not None:
            attach_by_mode(hub, row, by_mode, stats)
        hubs.append(hub)

    payload = json.dumps(hubs, ensure_ascii=False, indent=1)
    banner = (
        "/* AUTO-GENERATED by scripts/generate_hubs_data.py — do not edit by hand.\n"
        f" * Source: {Path(args.xlsx).name} · sheet \"{ws.title}\" · {len(hubs)} hubs. */\n"
    )
    Path(args.out).write_text(banner + "window.HUBS = " + payload + ";\n", encoding="utf-8")
    print(f"Wrote {len(hubs)} hubs -> {args.out}")
    if by_mode is None:
        print(f"No demand-by-mode file ({by_mode_path.name}); the drawer shows no split by mode.")
    else:
        print(f"Demand by mode ({by_mode_path.name}): {stats['matched']} hubs matched, "
              f"{stats['missing']} not in the file, {len(stats['mismatched'])} with a different TotalDemand")
        if stats["mismatched"]:
            print("  WARNING: TotalDemand differs for groups "
                  f"{stats['mismatched'][:20]}; are both files from the same run? Those hubs get no split.")


if __name__ == "__main__":
    main()
