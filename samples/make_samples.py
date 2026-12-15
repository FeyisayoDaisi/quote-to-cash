"""Six months of signed quotes, a hand-kept invoice ledger and a bank file for an invented company, with every
right answer written down. The schedule maths here is separate from engine/billing.js on purpose, so each checks the other.
Run: python3 samples/make_samples.py            the set the rules were built on
     python3 samples/make_samples.py 2027 fresh   a second set, used only for the final score"""
import csv, json, pathlib, random, sys, datetime as dt
SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 1411
H = pathlib.Path(__file__).parent / (sys.argv[2] if len(sys.argv) > 2 else "."); H.mkdir(exist_ok=True); R = random.Random(SEED); TODAY = dt.date(2026, 12, 14)
A = "Alder Birch Cedar Dune Ember Falcon Garnet Harbour Iris Juniper Kestrel Lark Maple Nimbus Orchid Pine Quartz Raven Sable Tamar Umber Vale Willow Yarrow Zephyr".split()
B = "Analytics,Logistics,Foods,Health,Media,Energy,Textiles,Studios,Legal,Freight".split(",")
names = [f"{a} {b} {s}" for a in A for b in B for s in (R.choice(["Ltd", "Inc", "LLC", "Group"]),)]; R.shuffle(names); CL = names[:70]
OWN = ["Ana Reyes", "Ben Osei", "Chloe Martin", "David Kim", "Efua Mensah"]
def add(d, m): y = d.year + (d.month - 1 + m) // 12; mo = (d.month - 1 + m) % 12 + 1; return dt.date(y, mo, min(d.day, 28))
quotes, due = [], []
for i in range(120):
    c = CL[i] if i < 70 else R.choice(CL); signed = dt.date(2026, 6, 1) + dt.timedelta(R.randint(0, 178)); bill = R.choice(["upfront", "quarterly", "quarterly", "monthly", "monthly"])
    start = add(signed.replace(day=min(signed.day, 28)), 0) + dt.timedelta(R.randint(0, 14)); start = start.replace(day=min(start.day, 28))
    term = R.choice([12, 12, 24]); free = 0 if R.random() < .75 else (3 if bill == "quarterly" else R.choice([1, 2])); step = {"upfront": term - free, "quarterly": 3, "monthly": 1}[bill]
    value = round(R.randint(60, 900) * term * R.choice([1, 1, 1.15]) , 0); fee = R.choice([0, 0, 500, 1500, 2500]); tax = R.choice([0, 0, 7.5, 20])
    q = dict(quote_id=f"Q-{3000+i}", client=c, billing_email="accounts@" + c.lower().replace(" ", "") + ".example", owner=R.choice(OWN), signed_date=signed.isoformat(), start_date=start.isoformat(), term_months=term, free_months=free,
             billing=bill, contract_value=value, setup_fee=fee, tax_pct=tax, terms_days=R.choice([14, 30, 30, 45]), po_required=False, po_number="", crm_amount=value + fee, discount_pct=R.choice([0, 5, 8, 10, 15, 18]), discount_approved=True)
    quotes.append(q); n = (term - free) // step; cents = int(round(value * 100)); each = cents // n
    if fee: due.append(dict(quote_id=q["quote_id"], kind="setup", period="setup", date=signed, net=fee * 100, q=q))
    for k in range(n):
        d = add(start, free + k * step); due.append(dict(quote_id=q["quote_id"], kind="plan", period=d.strftime("%Y-%m"), date=d, net=each + (cents - each * n if k == n - 1 else 0), q=q))
for d in due: d["total"] = d["net"] + int(d["net"] * d["q"]["tax_pct"] / 100 + .5)
# ---- quotes that must wait for a person ----
holds = {}
pick = R.sample(range(120), 16)
for k, i in enumerate(pick):
    q = quotes[i]
    if k < 4: q["billing_email"] = ""; w = "no_billing_email"
    elif k < 9: q["po_required"] = True; w = "po_missing"
    elif k < 13: q["crm_amount"] += R.choice([-600, 900, 1200]); w = "amount_differs_from_crm"
    else: q["discount_pct"] = 35; q["discount_approved"] = False; w = "discount_not_approved"
    holds[q["quote_id"]] = w
# ---- the ledger someone kept by hand ----
now = [d for d in due if d["date"] <= TODAY - dt.timedelta(10)]; bad = R.sample(range(len(now)), 20); led, leaks, no = [], [], 5000
def row(d, total, period=None, late=None):
    global no; no += 1; day = d["date"] + dt.timedelta(late if late is not None else R.choice([0, 1, 2, 3, 5, 8])); q = d["q"]
    r = dict(invoice=f"INV-{no}", quote_id=q["quote_id"], client=q["client"], owner=q["owner"], period=period or d["period"], invoice_date=day, due_date=day + dt.timedelta(q["terms_days"]), total=total / 100); led.append(r); return r
for i, d in enumerate(now):
    k = bad.index(i) if i in bad else -1; lk = lambda t, v: leaks.append(dict(quote_id=d["quote_id"], period=d["period"], type=t, amount=round(v / 100, 2)))
    if 0 <= k < 9: lk("never_invoiced", d["total"]); continue
    if 9 <= k < 17:
        wrong = d["net"] if d["total"] != d["net"] and k % 2 else int(d["total"] * R.choice([.9, .85, 1.1])); row(d, wrong); lk("wrong_amount", d["total"] - wrong); continue
    row(d, d["total"])
    if k >= 17: row(d, d["total"], late=9); lk("billed_twice", -d["total"])
fr = [q for q in quotes if q["free_months"] and dt.date.fromisoformat(q["start_date"]) < dt.date(2026, 11, 1)]
for q in R.sample(fr, 3):
    s = dt.date.fromisoformat(q["start_date"]); e = next(d for d in due if d["quote_id"] == q["quote_id"] and d["kind"] == "plan"); row(dict(e, date=s), e["total"], period=s.strftime("%Y-%m")); leaks.append(dict(quote_id=q["quote_id"], period=s.strftime("%Y-%m"), type="billed_in_free_month", amount=-e["total"] / 100))
led.sort(key=lambda r: (r["invoice_date"], r["invoice"]))
# ---- money in ----
bank, truth, pid = [], {}, 0
def pay(day, payer, ref, amt, alloc, why):
    global pid; pid += 1; k = f"B{pid:03d}"; bank.append(dict(payment_id=k, date=day, payer=payer, reference=ref, amount=round(amt, 2))); truth[k] = dict(to=alloc, why=why)
left = [r for r in led if r["invoice_date"] <= TODAY - dt.timedelta(12)]; R.shuffle(left); byc = {}
for r in left: byc.setdefault(r["client"], []).append(r)
used = set(); when = lambda r: min(TODAY, max(r["invoice_date"] + dt.timedelta(3), r["due_date"] + dt.timedelta(R.choice([-10, -6, -3, -1, 0, 2, 6, 11]))))
def up(n): return n.upper()
for c in [c for c, v in byc.items() if len(v) >= 2][:9]:            # one payment for several invoices
    v = sorted(byc[c], key=lambda r: r["invoice"])[:2]; used |= {r["invoice"] for r in v}; k = len(used) // 2
    pay(max(when(r) for r in v), up(c), " ".join(r["invoice"] for r in v) if k % 3 else "", sum(r["total"] for r in v), {r["invoice"]: r["total"] for r in v}, "combined")
rest = [r for r in left if r["invoice"] not in used]; plan = ["ref"] * 100 + ["messy"] * 22 + ["quote"] * 10 + ["noref"] * 24 + ["fee"] * 12 + ["part"] * 8 + ["parent"] * 6 + ["twice"] * 4; R.shuffle(plan)
for r, how in zip(rest, plan[: int(len(rest) * .74)]):
    d, c, t, n = when(r), r["client"], r["total"], r["invoice"]; one = {n: t}
    if how == "ref": pay(d, up(c), n, t, one, how)
    elif how == "messy": pay(d, up(c), R.choice([n.replace("INV-", "inv "), n.replace("INV-", "Invoice no."), n.replace("-", ""), "PAYMENT " + n[4:]]), t, one, how)
    elif how == "quote": pay(d, up(c), r["quote_id"], t, one, how)
    elif how == "noref": pay(d, up(c).rsplit(" ", 1)[0], R.choice(["", "TRANSFER", "services"]), t, one, how)
    elif how == "fee": f = R.choice([15, 20, 25, 35]); pay(d, up(c), n, t - f, {n: t - f}, how)
    elif how == "part": pay(d, up(c), n, round(t / 2, 2), {n: round(t / 2, 2)}, how)
    elif how == "parent": pay(d, R.choice(A).upper() + " HOLDINGS", "", t, one, how)
    elif how == "twice": pay(d, up(c), n, t, one, "ref"); pay(min(TODAY, d + dt.timedelta(4)), up(c), n, t, {}, how)
for k in range(6): pay(TODAY - dt.timedelta(R.randint(5, 120)), R.choice(["TAX OFFICE", "CARD REFUND", "J SMITH", "INTEREST"]), "", R.randint(40, 4000), {}, "not a client")
bank.sort(key=lambda b: (b["date"], b["payment_id"]))
# ---- who must not be chased, and who should be ----
got = {}
for b in truth.values():
    for n, v in b["to"].items(): got[n] = got.get(n, 0) + v
owed = lambda r: r["total"] - got.get(r["invoice"], 0) > 35.001
late = [r for r in led if r["due_date"] <= TODAY - dt.timedelta(3) and owed(r)]; R.shuffle(late); notes = []
for r in late[:6]: notes.append(dict(invoice=r["invoice"], note="dispute", until=""))
for k, r in enumerate(late[6:13]): notes.append(dict(invoice=r["invoice"], note="promised", until=(TODAY + dt.timedelta(4 if k < 5 else -3)).isoformat()))
quiet = {n["invoice"] for n in notes if n["note"] == "dispute" or n["until"] >= TODAY.isoformat()}
chase = sorted(r["invoice"] for r in late if r["invoice"] not in quiet)
def out(name, rows):
    with open(H / name, "w", newline="") as f: w = csv.DictWriter(f, rows[0].keys(), lineterminator="\n"); w.writeheader(); w.writerows(rows)
out("quotes.csv", quotes); out("ledger.csv", led); out("bank.csv", bank); out("notes.csv", notes)
(H / "answers.json").write_text(json.dumps(dict(today=TODAY.isoformat(), holds=holds, leaks=leaks, chase=chase, payments=truth,
    schedule=[dict(quote_id=d["quote_id"], period=d["period"], date=d["date"].isoformat(), total=d["total"] / 100) for d in due]), indent=1))
from collections import Counter
print(len(quotes), "quotes", len(due), "invoices planned", len(led), "in ledger", len(bank), "payments", Counter(v["why"] for v in truth.values()), "to chase", len(chase), "quiet", len(quiet), Counter(l["type"] for l in leaks))
