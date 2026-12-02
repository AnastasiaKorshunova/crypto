// Builds Assignment7_MultiSig_Documentation.docx (business view of the MultiSig wallet).
// Testnet evidence is read from deployments/cronosTestnet.json when it exists.
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType,
  AlignmentType, HeadingLevel, LevelFormat, ExternalHyperlink, BorderStyle, PageBreak, Footer, PageNumber, ImageRun,
} = require("docx");

const ROOT = path.join(__dirname, "..");
const depFile = path.join(ROOT, "deployments", "cronosTestnet.json");
const dep = fs.existsSync(depFile) ? JSON.parse(fs.readFileSync(depFile, "utf8")) : null;
const EXPL = "https://explorer.cronos.org/testnet";

const FONT = "Arial";
const ACCENT = "1F3A8A";
const W = 9638; // A4 text width with 2 cm margins (DXA)

// ---------- helpers
const t = (text, o = {}) => new TextRun({ text, font: FONT, ...o });
const p = (children, o = {}) =>
  new Paragraph({ spacing: { after: 120, line: 288 }, ...o, children: typeof children === "string" ? [t(children)] : children });
const h1 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [t(s)] });
const h2 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [t(s)] });
const bullet = (children) =>
  new Paragraph({ numbering: { reference: "bullets", level: 0 }, spacing: { after: 60, line: 276 },
    children: typeof children === "string" ? [t(children)] : children });
const num = (children, ref = "steps") =>
  new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 60, line: 276 },
    children: typeof children === "string" ? [t(children)] : children });
const b = (s) => t(s, { bold: true });
const mono = (s) => t(s, { font: "Courier New", size: 18 });
const link = (label, url) =>
  new ExternalHyperlink({ link: url, children: [t(label, { color: "1D4ED8", underline: {}, font: "Courier New", size: 18 })] });
const short = (h) => (h ? h.slice(0, 10) + "…" + h.slice(-6) : "");

const border = { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" };
const borders = { top: border, bottom: border, left: border, right: border };
function cell(content, width, o = {}) {
  const kids = (Array.isArray(content) ? content : [content]).map((c) =>
    c instanceof Paragraph ? c : new Paragraph({ spacing: { after: 0 }, children: typeof c === "string" ? [t(c, { size: 19, ...(o.bold ? { bold: true, color: o.color } : {}) })] : [c] }));
  return new TableCell({
    width: { size: width, type: WidthType.DXA }, borders,
    shading: o.fill ? { type: ShadingType.CLEAR, color: "auto", fill: o.fill } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 }, children: kids,
  });
}
function table(widths, header, rows) {
  const total = widths.reduce((a, c) => a + c, 0);
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, children: header.map((h, i) => cell(h, widths[i], { fill: ACCENT, bold: true, color: "FFFFFF" })) }),
      ...rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, widths[i], { fill: ri % 2 ? "F1F5F9" : undefined })) })),
    ],
  });
}
const gap = () => new Paragraph({ spacing: { after: 80 }, children: [] });

// Lifecycle as a row of coloured boxes with arrows between them.
function flow(steps) {
  const arrowW = 360;
  const boxW = Math.floor((W - arrowW * (steps.length - 1)) / steps.length);
  const widths = [];
  const cells = [];
  steps.forEach(([title, sub, fill], i) => {
    widths.push(boxW);
    cells.push(new TableCell({
      width: { size: boxW, type: WidthType.DXA }, borders, shading: { type: ShadingType.CLEAR, color: "auto", fill },
      margins: { top: 100, bottom: 100, left: 80, right: 80 },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 40 }, children: [t(title, { bold: true, size: 20 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [t(sub, { size: 16, color: "334155" })] }),
      ],
    }));
    if (i < steps.length - 1) {
      const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
      widths.push(arrowW);
      cells.push(new TableCell({ width: { size: arrowW, type: WidthType.DXA }, borders: { top: none, bottom: none, left: none, right: none },
        verticalAlign: "center",
        children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [t("→", { bold: true, size: 28, color: ACCENT })] })] }));
    }
  });
  return new Table({ width: { size: widths.reduce((a, c) => a + c, 0), type: WidthType.DXA }, columnWidths: widths, rows: [new TableRow({ children: cells })] });
}

// ---------- screenshots: Screens/<name> is inserted if it exists, otherwise a labelled placeholder
const SCREENS = path.join(ROOT, "Screens");
function imageSize(buf, ext) {
  if (ext === "png") return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  for (let i = 2; i < buf.length;) { // jpeg: find SOFn marker
    const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
    i += 2 + len;
  }
  return { w: 1600, h: 900 };
}
let shotNo = 0;
function screenshot(file, caption) {
  shotNo++;
  const label = `Screenshot ${shotNo}. ${caption}`;
  const base = file.replace(/\.(png|jpe?g)$/i, "");
  const found = ["png", "jpg", "jpeg"].map((e) => path.join(SCREENS, `${base}.${e}`)).find((f) => fs.existsSync(f));
  const cap = new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 200 }, children: [t(label, { italics: true, size: 18, color: "475569" })] });
  if (found) {
    const ext = found.split(".").pop().toLowerCase().replace("jpeg", "jpg");
    const buf = fs.readFileSync(found);
    const { w, h } = imageSize(buf, ext);
    const maxW = 600, maxH = 380; // points
    const k = Math.min(maxW / w, maxH / h, 1);
    return [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120 }, keepNext: true,
      children: [new ImageRun({ type: ext, data: buf, transformation: { width: Math.round(w * k), height: Math.round(h * k) },
        altText: { title: label, description: caption, name: base } })] }), cap];
  }
  const dash = { style: BorderStyle.DASHED, size: 8, color: "94A3B8" };
  return [new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: [W],
    rows: [new TableRow({ height: { value: 1700, rule: "atLeast" }, cantSplit: true, children: [new TableCell({
      width: { size: W, type: WidthType.DXA }, borders: { top: dash, bottom: dash, left: dash, right: dash },
      shading: { type: ShadingType.CLEAR, color: "auto", fill: "F8FAFC" }, verticalAlign: "center",
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [t(`[ ${label} ]`, { bold: true, size: 20, color: "64748B" })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [t(`put the image in Screens/${base}.png and run npm run docs`, { size: 16, color: "94A3B8" })] }),
      ] })] })],
  }), new Paragraph({ spacing: { after: 160 }, children: [] })];
}

// ---------- links
const REPO = "https://github.com/AnastasiaKorshunova/crypto/tree/main/7";
function linksSection() {
  const rows = [];
  if (dep) {
    rows.push(["Our treasury wallet (Cronos Explorer)", link(dep.wallet, `${EXPL}/address/${dep.wallet}`)]);
    rows.push(["Wallet program v1 (logic)", link(dep.implementation, `${EXPL}/address/${dep.implementation}`)]);
    if (dep.implementationV2) rows.push(["Wallet program v2 (after the approved update)", link(dep.implementationV2, `${EXPL}/address/${dep.implementationV2}`)]);
    rows.push([dep.tokenSymbol && dep.tokenSymbol !== "TTT" ? `Company token ${dep.tokenSymbol} (from assignment 6)` : "Test token TTT", link(dep.token, `${EXPL}/address/${dep.token}`)]);
  } else {
    rows.push(["Our treasury wallet (Cronos Explorer)", "added automatically after deployment"]);
  }
  rows.push(["Web page for the team", "web/index.html — run “npm run web”, open http://localhost:8077"]);
  rows.push(["Source code and tests", link(REPO, REPO)]);
  rows.push(["Test reports (Allure)", "allure-reports/full_suite/index.html — run “npm run test:allure”"]);
  rows.push(["Cronos test network", link("explorer.cronos.org/testnet", EXPL)]);
  return [table([3400, 6238], ["What", "Link"], rows)];
}

// ---------- evidence section (from deployments json)
function evidence() {
  if (!dep) {
    return [p([t("Deployment evidence will be filled in automatically after running ", { italics: true }), mono("npm run deploy"), t(" and ", { italics: true }), mono("npm run docs"), t(".", { italics: true })])];
  }
  const ROLE_DEMO = ["Employee 1 — accountant", "Employee 2 — colleague"];
  const rows = [
    ["Network", "Cronos Testnet (chain id 338)"],
    ["Treasury (MultiSigProxy — permanent address)", link(dep.wallet, `${EXPL}/address/${dep.wallet}`)],
    ["Logic v1 (implementation)", link(dep.implementation, `${EXPL}/address/${dep.implementation}`)],
    ...(dep.implementationV2 ? [["Logic v2 (installed by multi-sig upgrade)", link(dep.implementationV2, `${EXPL}/address/${dep.implementationV2}`)]] : []),
    [dep.tokenSymbol && dep.tokenSymbol !== "TTT" ? `Company token (${dep.tokenSymbol}, from assignment 6)` : "Test token (TTT)", link(dep.token, `${EXPL}/address/${dep.token}`)],
    ["Large-payment limit", `${dep.largePaymentLimit} TCRO`],
    ...dep.employees.map((o, i) => [ROLE_DEMO[i] ?? `Employee ${i + 1}`, link(o, `${EXPL}/address/${o}`)]),
    ...dep.managers.map((o, i) => [`Director (manager)${dep.managers.length > 1 ? " " + (i + 1) : ""} — installed the wallet`, link(o, `${EXPL}/address/${o}`)]),
    ...(dep.compliance || []).map((o) => ["Screening service", link(o, `${EXPL}/address/${o}`)]),
  ];
  if (dep.recipient) rows.push(["Supplier (payout recipient)", link(dep.recipient, `${EXPL}/address/${dep.recipient}`)]);
  const LABELS = {
    deployImplementation: "Deploy treasury logic v1 (implementation)", deployProxy: "Deploy the treasury proxy, initialised with roles and limit",
    deployToken: "Deploy TestToken (10 000 TTT minted to the treasury)",
    deployImplementationV2: "Deploy treasury logic v2 (not active until approved)",
    upgradeProposal: "Upgrade proposal: upgradeToAndCall(v2) prepared by the manager",
    upgradeChangeRequest: "Upgrade: change request attached (SHA-256)",
    upgradeReview: "Upgrade: independent code review recorded (PASS)",
    upgradeManagerSign: "Upgrade: signed by the manager",
    depositToWallet: "Fund the treasury with TCRO",
    fundTreasuryToken: `Transfer ${dep.tokenSymbol ?? ""} tokens (assignment 6) from the director to the treasury`,
    failedEarlyExecute: "Execute #0 with a single signature → refused (NotEnoughConfirmations)",
  };
  const label = (k) => LABELS[k] ?? k
    .replace(/^gasFor_(.*)/, "Gas money sent to member $1")
    .replace(/^submit_0$/, "#0 routine 1 TCRO prepared by employee 1")
    .replace(/^submit_1$/, "#1 “vacation” 0.5 TCRO prepared by employee 1")
    .replace(/^submit_2$/, "#2 large 3 TCRO prepared by employee 1")
    .replace(/^submit_3$/, "#3 500 TTT token payout prepared by employee 1")
    .replace(/^submit_(\d+)/, "Proposal #$1 prepared")
    .replace(/^submit_4$/, "#4 12 500 EUR bank payment order prepared by employee 1")
    .replace(/^submit_5$/, "#5 1 TCRO to a sanctioned party prepared by employee 1")
    .replace(/^doc_(\d+)_(.*)/, "#$1 document attached: $2 (SHA-256)")
    .replace(/^check_(\d+)_(\w+)/, "#$1 compliance check recorded by the screening service: $2")
    .replace(/^sign_(\d+)_employee1/, "#$1 signed by employee 1 (after the check)")
    .replace(/^managerSign_(\d+)/, "#$1 signed by the manager")
    .replace(/^managerSignRefused_(\d+)/, "#$1 manager signature refused (screening FAILED)")
    .replace(/^refusedSignBeforeCheck$/, "Sign #0 before the check → refused (ComplianceCheckRequired)")
    .replace(/^refusedSignSanctioned_(\d+)/, "Sign #$1 after a FAILED check → refused (ComplianceCheckRequired)")
    .replace(/^refusedSingleSignature$/, "Execute #0 with one signature → refused (NotEnoughConfirmations)")
    .replace(/^gasForComplianceService$/, "Gas money sent to the compliance service")
    .replace(/^refused_(\d+)_(\w+)/, "Execute #$1 → refused on-chain ($2)")
    .replace(/^ui_(.*)/, "$1");
  const txRows = Object.entries(dep.txs).map(([k, h]) => [label(k), link(short(h), `${EXPL}/tx/${h}`)]);
  return [
    table([3400, 6238], ["Item", "Value"], rows),
    gap(),
    p("Every step below is a real transaction you can open on the Cronos explorer:"),
    table([5800, 3838], ["Business step", "Transaction"], txRows),
    gap(),
    p("Steps the employees did on the web page with MetaMask (preparing, signing, paying) are listed on the wallet's explorer page. Screenshots are in the Screens folder."),
  ];
}

// ---------- content (short version for a small company)
const children = [
  new Paragraph({ spacing: { before: 600, after: 120 }, children: [t("Company Treasury with Two Signatures", { bold: true, size: 44, color: ACCENT })] }),
  new Paragraph({ spacing: { after: 300 }, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: ACCENT, space: 6 } },
    children: [t("Our payment approval journal on the blockchain — a guide for a small company · Blockchain & Crypto, Module 7", { size: 22, color: "475569" })] }),

  h2("Links"),
  ...linksSection(),

  h1("1. The idea in one minute"),
  p("Our company is small: an accountant, a colleague who helps with payments, and the director. We pay suppliers every week, and we need to be sure that every payment was checked by two people — and be able to prove it later to an auditor."),
  p([t("We use a smart contract on the blockchain as our "), b("payment approval journal"), t(". Every payment is entered there together with the "), b("hash of the invoice"), t(" and the "), b("hash of the sanctions-screening report"), t(" (a hash is a digital fingerprint of the file — the files themselves stay private). Then two people sign, and only then is the payment made. Nothing in the journal can be edited or deleted afterwards — not even by the director.")]),
  p([t("The main rule: "), b("no payment goes out on one person's decision"), t(". One person prepares it, another checks and signs. This is the classic “four-eyes” rule that banks and auditors expect — here it is enforced by code that nobody can switch off.")]),
  p([t("In this demo the payments are made in test coins (TCRO) on the Cronos test network, so you can see that money really moves only after approval. The same journal can also approve ordinary bank transfers (see section 4).", { italics: true })]),

  h1("2. Who is who"),
  table([2200, 4200, 3238], ["Role", "What they do", "In our company"], [
    ["Employee", "Prepares payments and checks colleagues' payments.", "Accountant (employee 1), colleague (employee 2)"],
    ["Manager", "Steps in when someone is on vacation; must sign big or unusual payments.", "Director"],
    ["Screening service", "An outside service that checks the receiver against sanctions lists. Can only say “OK” or “not OK” — it cannot sign or pay.", "External provider (automatic)"],
  ]),
  p("Anyone can send money into the wallet. Only the people above can take money out — and never alone."),
  ...screenshot("01_ui_overview", "Our web page: balances, limit, the team with their roles, and the list of payments."),

  h1("3. The rules"),
  table([4600, 5038], ["Situation", "Who must sign"], [
    ["Normal payment (up to the limit; in the demo 2 TCRO)", "Two people, at least one employee — usually accountant + colleague"],
    ["Colleague is on vacation", "Employee + director instead"],
    ["Big payment (above the limit), token or bank payment", "Two people, and one of them must be the director"],
    ["Changing the team, the limit or the wallet's program", "Employee + director"],
    ["Receiver did not pass the sanctions check", "Nobody can sign — the payment is blocked"],
    ["One person alone — even the director", "Never possible"],
  ]),
  ...screenshot("02_refused_large", "A big payment signed by two employees is refused: “director's signature needed”."),

  h1("4. How a payment goes"),
  flow([
    ["1. Prepare", "accountant enters payment, attaches invoice", "DBEAFE"],
    ["2. Check", "screening service: receiver OK?", "FCE7F3"],
    ["3. Sign", "two people sign (director if needed)", "E0E7FF"],
    ["4. Pay", "anyone of them presses Execute", "DCFCE7"],
  ]),
  gap(),
  bullet([b("Files stay private. "), t("Only the SHA-256 hashes of the invoice and of the sanctions report are saved on the blockchain. Later anyone can prove that exactly these files existed before the payment.")]),
  bullet([b("Changed your mind? "), t("Before the payment is executed you can withdraw your signature.")]),
  bullet([b("Bank payments too. "), t("The same process can approve a normal bank transfer: the wallet then only records the approved payment order, and the bank integration sends the money.")]),
  bullet([b("Clear refusals. "), t("If something is missing, the wallet says exactly what: “not enough signatures”, “director's signature needed”, “screening not passed”.")]),
  ...screenshot("03_metamask_sign", "Signing a payment in MetaMask."),
  ...screenshot("04_executed_payment", "The executed payment on the Cronos explorer."),
  ...screenshot("05_sanctions_blocked", "A payment to a receiver who failed the sanctions check: blocked, nobody can sign."),

  h1("5. Why this protects the company"),
  bullet([b("Stolen phone or key: "), t("one key is not enough to send money — not even the director's.")]),
  bullet([b("Mistakes: "), t("a wrong amount or account is caught by the second person.")]),
  bullet([b("Fraud and pressure: "), t("“Urgent! I'm the director, pay now!” does not work — a second independent signature is always needed.")]),
  bullet([b("Vacations: "), t("payments do not stop — the director replaces the absent person.")]),
  bullet([b("Audit: "), t("every step (invoice, check, each signature, payment) is saved with date and time on a public blockchain and cannot be changed later. Our web page has an audit view and a “verify a document” button for the auditor.")]),
  ...screenshot("06_audit_trail", "Audit trail of one payment: invoice → check passed → signatures → paid, with dates."),
  ...screenshot("07_verify_document", "“Verify a document”: the invoice PDF matches the fingerprint saved on the blockchain."),

  h1("6. Can the rules be changed?"),
  p("Yes, but only together. Adding or removing people, changing the limit and even updating the wallet's program follow the same rule: an employee and the director must both agree. The wallet keeps the same address, money and history after an update. There is no “admin” — the person who installed the wallet has no special power."),
  ...screenshot("08_upgrade_v2", "After the approved update the wallet runs program version 2.0.0 — same address, same money."),

  h1("7. How do we know the signers are different people?"),
  p("The blockchain only knows keys, not people. It guarantees that two different keys signed — that each key belongs to a different person is our company's procedure:"),
  bullet([b("Own wallet, own device. "), t("Each person creates their own wallet (ideally a hardware wallet). The director never creates keys for others and never sees them.")]),
  bullet([b("Signed ownership statement. "), t("Each member signs a short text with their key: “I, Anna, accountant, control address 0x…”. Anyone can check that the signature really comes from that address — and any change to the text breaks it. HR keeps the file and may also sign it with Smart-ID / Mobile-ID, which links it to the real person.")]),
  bullet([b("Live check by the auditor. "), t("The auditor creates a random code and asks each member to sign it in front of them. One person cannot be three people on three devices at the same time.")]),
  bullet([b("Warning signs. "), t("If all “employees” always sign within the same minute from the same place, or got all their fees from the director's address, the auditor should ask questions.")]),
  p("Our web page has both tools: “Sign statement in MetaMask” for members and “Verify” for the auditor."),
  ...screenshot("09_proof_of_control", "Proof of control: a signed ownership statement is verified; a changed text is rejected."),

  h1("8. Privacy: what is public and what is not"),
  p("A public blockchain can be read by anyone, forever. So we write there only what proves the process, never the business details:"),
  table([4819, 4819], ["On the blockchain (public)", "Never on the blockchain"], [
    ["Hashes (fingerprints) of the invoice, the sanctions report and the payment order", "The files themselves"],
    ["Screening result: passed / failed", "Amounts in EUR, IBANs, bank details"],
    ["Who signed (wallet address and role) and when", "Names of people and suppliers"],
    ["That a payment was approved and released", "Invoice and payment-order numbers"],
  ]),
  p("Why not even hashed numbers? A hash of a long PDF cannot be reversed, but short numbers like “PO-2026-0042” follow a known pattern and can be guessed in a split second by trying all options. So we simply do not store them. The bank integration finds the right payment order in our accounting system by the fingerprint of its PDF. (In the demo the test-coin amounts are visible — they are not real money.)"),

  h1("9. What it does not protect against"),
  bullet("If an employee and the director agree to do something wrong, the wallet will allow it."),
  bullet("Lost keys: keep each key on its own device and replace people who leave."),
  bullet("Signing without reading: always check the receiver and amount before you sign."),
  bullet("The screening result is only as good as the outside service that gives it."),
  bullet("Each signature costs a small network fee (a fraction of a cent on Cronos)."),

  h1("10. How we tested it"),
  p([t("The contract has "), b("48 automated tests"), t(" covering every rule above, with 100% of the code tested. The results are shown in Allure reports (smoke, critical and full suite). The whole process was then run on the public "), b("Cronos test network"), t(" with real transactions:")]),
  ...screenshot("10_allure_report", "Allure report: all tests passed."),
  ...screenshot("11_terminal_deploy", "Deployment in the terminal."),
  ...evidence(),

  h1("11. Reflection"),
  p("For crypto, “whoever has the key has the money”. Multi-signature wallets are the standard way to remove this single point of failure, and most DAOs and crypto teams keep their funds this way. Several big hacks happened because a few keys of a small multi-sig were held by the same team — so who signs matters as much as how many sign. That is why our wallet uses roles (employee, director, screening service) instead of “any two keys”."),
  p("Building it showed that the basic idea is simple, but the real work is in the details: double signatures, withdrawn signatures, failed payments, vacations and safe changes of the rules. For a small company the result is simple to use: prepare, get it checked, two signatures, pay — with a record an auditor can trust."),
  p([t("Note on the demo: ", { italics: true }), t("all test accounts belong to one student, so one person held every key. In a real company each person has their own wallet.", { italics: true })]),
];

const doc = new Document({
  creator: "Assignment 7",
  title: "Company Treasury with Two Signatures",
  styles: {
    default: { document: { run: { font: FONT, size: 21 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 32, bold: true, color: ACCENT }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 25, bold: true, color: "0F172A" }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: {
    config: [
      { reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] },
      ...["steps", "example", "ui", "fiat"].map((reference) => ({
        reference, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 320 } } } }],
      })),
    ],
  },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [t("Company Treasury with Two Signatures — page ", { size: 16, color: "64748B" }), new TextRun({ children: [PageNumber.CURRENT], size: 16, color: "64748B", font: FONT })] })] }) },
    children,
  }],
});

const out = path.join(ROOT, "Assignment7_MultiSig_Documentation.docx");
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(out, buf);
  console.log("Wrote", out, dep ? "(with testnet evidence)" : "(evidence pending — no deployments/cronosTestnet.json yet)");
});
