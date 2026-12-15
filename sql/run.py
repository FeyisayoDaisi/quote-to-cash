"""Loads the sample files into SQLite and prints sql/report.sql. Run eval/run.js first."""
import csv, json, pathlib, sqlite3
R = pathlib.Path(__file__).parents[1]; db = sqlite3.connect(":memory:"); key = json.load(open(R/"samples/answers.json"))
def load(name, rows):
    cols = list(rows[0]); db.execute(f"CREATE TABLE {name} ({', '.join(c + (' REAL' if c in ('total', 'paid') else '') for c in cols)})"); db.executemany(f"INSERT INTO {name} VALUES ({','.join('?' * len(cols))})", [list(r.values()) for r in rows])
for n, f in (("quotes", "samples/quotes.csv"), ("ledger", "samples/ledger.csv"), ("paid", "results/first/paid.csv")): load(n, list(csv.DictReader(open(R/f))))
load("schedule", key["schedule"])
for q in (R/"sql/report.sql").read_text().split(";")[:-1]:
    c = db.execute(q, {"today": key["today"]} if ":today" in q else {}); print("\n" + " | ".join(d[0] for d in c.description)); [print(" | ".join(map(str, r))) for r in c]
