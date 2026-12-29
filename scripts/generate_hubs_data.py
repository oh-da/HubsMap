#!/usr/bin/env python3
"""Generate hubs-data.js from the Hub-Prioritization repo output xlsx.

The dashboard (index.html + app.js) expects a global ``window.HUBS`` array of
hub objects. This script reads the "Results" sheet produced by the hub
prioritization pipeline and maps its columns onto the schema app.js consumes.

When the run's ``hub_demand_by_mode.xlsx`` sits next to it (or is passed with
``--by-mode``), each hub also gets its daily demand split by mode for the
detail drawer. Hubs are matched on ``group``; a hub whose ``TotalDemand``
differs between the two files gets no split (the files are from different runs).

Each hub also carries ``scoring``: its line count per mode and its five criterion
scores (1-10), which the weights screen (weights.html) recombines under other mode
weights and criterion weights. ``window.HUBS_SCORING`` holds the criterion weights
the published score was made with, per hub type (see ``derive_weights``).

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


# mode key used by weights.js  ->  per-mode line-count column of the workbook
MODE_LINE_COLS = {
    "Funicular": "Funicular Lines",
    "Cable Line": "Cable Line Lines",
    "BRT": "BRT Lines",
    "LRT": "LRT Lines",
    "Metro": "Metro Lines",
    "Suburban Rail": "Suburban Rail Lines",
    "Interurban Rail": "Interurban Rail Lines",
    "HighSpeed Rail": "HighSpeed Rail Lines",
}

# criterion key used by weights.js  ->  normalised (1-10) column of the workbook
NORM_COLS = {
    "location": "RegionLocation_Norm",
    "service": "score_Norm",
    "terminal": "bus_terminal_Norm",
    "demand": "TotalDemand_Norm",
    "popEmp": "PopEmp_Score_Norm",
}


def build_scoring(row):
    """The inputs of the score: lines per mode and the five 1-10 criterion scores."""
    norms = {key: num(row.get(col), 6) for key, col in NORM_COLS.items()}
    if any(v is None for v in norms.values()):
        return None
    lines = {}
    for mode, col in MODE_LINE_COLS.items():
        n = num(row.get(col), 4)
        if n:
            lines[mode] = n
    return {"lines": lines, "norms": norms}


def solve_linear(a, b):
    """Solve the square system a x = b by Gaussian elimination; None when singular."""
    n = len(b)
    m = [list(a[i]) + [b[i]] for i in range(n)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        if abs(m[pivot][col]) < 1e-9:
            return None
        m[col], m[pivot] = m[pivot], m[col]
        for r in range(n):
            if r != col:
                f = m[r][col] / m[col][col]
                m[r] = [x - f * y for x, y in zip(m[r], m[col])]
    return [m[i][n] / m[i][i] for i in range(n)]


def derive_weights(rows):
    """Criterion weights behind ``Average_Simulated_Score``, per hub type.

    The published score is the mean of 10,000 random weight sets drawn per hub type, and
    that mean is linear: score = sum(criterion score x mean weight). So the mean weights
    (close to 20 % each) are recovered exactly by least squares over the hubs of a type.
    A type where that fails (too few hubs, a degenerate system, a poor fit) gets equal weights.
    """
    keys = list(NORM_COLS)
    equal = {k: round(1 / len(keys), 6) for k in keys}
    by_type = {}
    for row in rows:
        x = [num(row.get(NORM_COLS[k])) for k in keys]
        y = num(row.get("Average_Simulated_Score"))
        if y is None or any(v is None for v in x):
            continue
        by_type.setdefault(text(row.get("HubTypeHE")), []).append((x, y))
    out = {}
    for hub_type, obs in by_type.items():
        n = len(keys)
        ata = [[sum(x[i] * x[j] for x, _ in obs) for j in range(n)] for i in range(n)]
        aty = [sum(x[i] * y for x, y in obs) for i in range(n)]
        w = solve_linear(ata, aty) if len(obs) >= n else None
        ok = (
            w is not None
            and all(0 <= v <= 1 for v in w)
            and abs(sum(w) - 1) < 1e-3
            and max(abs(sum(a * b for a, b in zip(x, w)) - y) for x, y in obs) < 1e-4
        )
        out[hub_type] = {k: round(v, 6) for k, v in zip(keys, w)} if ok else equal
    return out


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
    all_rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        row = dict(zip(headers, r))
        all_rows.append(row)
        hub = build_hub(row)
        # skip only rows that can't be placed on the map (no usable
        # coordinates); a missing HubNameHE is fine — it gets a fallback name.
        if hub["lat"] is None or hub["lng"] is None:
            continue
        if by_mode is not None:
            attach_by_mode(hub, row, by_mode, stats)
        scoring = build_scoring(row)
        if scoring is not None:
            hub["scoring"] = scoring
        hubs.append(hub)

    payload = json.dumps(hubs, ensure_ascii=False, indent=1)
    banner = (
        "/* AUTO-GENERATED by scripts/generate_hubs_data.py — do not edit by hand.\n"
        f" * Source: {Path(args.xlsx).name} · sheet \"{ws.title}\" · {len(hubs)} hubs. */\n"
    )
    weights = json.dumps({"weights": derive_weights(all_rows)}, ensure_ascii=False, indent=1)
    Path(args.out).write_text(
        banner + "window.HUBS = " + payload + ";\n" + "window.HUBS_SCORING = " + weights + ";\n",
        encoding="utf-8",
    )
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
