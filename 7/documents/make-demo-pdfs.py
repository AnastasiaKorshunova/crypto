"""Generates the demo input files once: supplier invoices, a bank payment order and the screening
reports that the EXTERNAL compliance provider would send back (PDF + verdict in results.json).
invariant=1 keeps the PDFs byte-identical between runs, so their SHA-256 hashes are stable."""
import json
import os
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUPPLIER = "Demo Supplier UAB, Vilnius, LT"
SANCTIONED = "Demo Sanctioned Trading LLC"

PAYMENTS = [  # proposal id, invoice no, beneficiary, amount, purpose
    (0, "INV-1001", SUPPLIER, "1 TCRO", "Office supplies"),
    (1, "INV-1002", SUPPLIER, "0.5 TCRO", "Courier services"),
    (2, "INV-1003", SUPPLIER, "3 TCRO", "Server hardware"),
    (3, "INV-1004", SUPPLIER, "500 TTT", "Licence fee"),
    (4, "INV-1005", SUPPLIER, "12 500.00 EUR (bank transfer)", "Consulting"),
    (5, "X-666", SANCTIONED, "1 TCRO", "Consulting"),
]


def pdf(path, title, lines, footer):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    c = canvas.Canvas(path, pagesize=A4, invariant=1)
    c.setTitle(title)
    w, h = A4
    c.setFont("Helvetica-Bold", 18)
    c.drawString(60, h - 80, title)
    c.setFont("Helvetica", 11)
    y = h - 120
    for label, value in lines:
        c.setFont("Helvetica-Bold", 11)
        c.drawString(60, y, label)
        c.setFont("Helvetica", 11)
        c.drawString(220, y, value)
        y -= 20
    c.setFont("Helvetica-Oblique", 9)
    c.drawString(60, 60, footer)
    c.save()


results = []
for pid, inv, who, amount, purpose in PAYMENTS:
    pdf(os.path.join(ROOT, "documents", f"invoice-{inv}.pdf"), f"Invoice {inv}",
        [("Supplier:", who), ("Bill to:", "Demo Company UAB"), ("Amount:", amount),
         ("Purpose:", purpose), ("Date:", "2026-12-01")],
        "Demo document generated for the Module 7 assignment.")
    hit = who == SANCTIONED
    verdict = "FAIL" if hit else "PASS"
    report = f"compliance/reports/screening-{inv}.pdf"
    pdf(os.path.join(ROOT, report), f"Sanctions screening report #{pid}",
        [("Provider:", "External screening service (demo)"), ("Subject:", who),
         ("Lists checked:", "EU consolidated, UN SC, OFAC SDN"), ("Date:", "2026-12-01"),
         ("Result:", "MATCH - DO NOT PAY" if hit else "NO MATCH - CLEAR"),
         ("Payment:", f"proposal #{pid}, invoice {inv}")],
        "Demo report standing in for a third-party screening provider's PDF.")
    results.append({"invoice": f"documents/invoice-{inv}.pdf", "report": report, "result": verdict})

pdf(os.path.join(ROOT, "documents", "payment-order-PO-2026-0042.pdf"), "Payment order PO-2026-0042",
    [("Beneficiary:", SUPPLIER), ("IBAN:", "LT00 0000 0000 0000 0000 (demo)"),
     ("Amount:", "12 500.00 EUR"), ("Purpose:", "Consulting, invoice INV-1005"), ("Prepared in:", "ERP")],
    "Demo payment order: only its SHA-256 hash is written on-chain.")

# upgrade of the contract logic: change request + independent code review (used by scripts/7-upgrade.ts)
pdf(os.path.join(ROOT, "documents", "change-request-CR-7-v2.pdf"), "Change request CR-7: treasury logic v2.0.0",
    [("Change:", "Install MultiSigWalletV2 behind the treasury proxy"), ("Reason:", "Add pending-proposals work queue"),
     ("Storage layout:", "unchanged (no new state variables)"), ("Requested by:", "Treasury manager"), ("Date:", "2026-12-01")],
    "Demo change request for the Module 7 assignment.")
pdf(os.path.join(ROOT, "compliance", "reports", "code-review-v2.pdf"), "Independent code review: MultiSigWalletV2",
    [("Reviewer:", "External reviewer (demo)"), ("Scope:", "MultiSigWalletV2.sol vs 1.0.0"),
     ("Tests:", "48 passing, 100% line coverage"), ("Storage layout:", "compatible"), ("Result:", "APPROVED")],
    "Demo review report standing in for an external auditor's PDF.")

with open(os.path.join(ROOT, "compliance", "results.json"), "w") as f:
    json.dump({"provider": "External screening service (demo)", "results": results}, f, indent=2)
    f.write("\n")
print("Generated", len(PAYMENTS), "invoices,", len(results), "screening reports and 1 payment order")
