import { assert, stringsOf } from "./lib/common.mjs";
import { BY_KEY, L, LOpt, swiftStr } from "./lib/swift.mjs";
import * as L10N from "./l10n.mjs";

// ---- plans.json (ADR 0010, ADR 0023) ----
// One paid plan is on sale (ADR 0093): Plus. Pro stays a real level (ADR
// 0045, ADR 0052): the server applies it from a grant or an old Pro product,
// and its limits equal Plus's. `onSale` says what a surface may sell; Pro and
// the pass stay in the registry as dormant data.
export const PLAN_LEVELS = ["free", "plus", "pro"];
export const PLAN_LIMIT_PLANS = ["account", "plus", "pro"];


export function validatePlans(plans, icons, caps, importSources) {
  assert(plans.version === 1, "plans.json: version must be 1");
  assert(plans.featureId in caps.capabilities, `plans.json: unknown featureId "${plans.featureId}"`);
  for (const f of ["name", "shortName", "proName", "headline", "subhead", "ladderHeadline", "accountNote", "agentNote"]) assert(typeof plans[f] === "string" && plans[f].length > 0, `plans.json: ${f} missing`);
  // House rule: rendered copy has no em or en dashes.
  for (const [p, v] of stringsOf(plans, "plans")) assert(!/[–—]/.test(v), `plans.json: ${p} contains an em or en dash`);
  assert(typeof plans.checkout?.open === "boolean", "plans.json: checkout.open must be a boolean");
  // ADR 0091 §4: no reverse trial. The stores run a free week on the yearly
  // plans (an introductory offer); the paywall shows it to eligible people.
  assert(plans.trial === undefined, "plans.json: the reverse trial is gone (ADR 0091 §4); the free week is introOffer");
  const io = plans.introOffer;
  assert(io && Number.isInteger(io.days) && io.days > 0, "plans.json: introOffer.days must be a positive integer");
  for (const f of ["label", "action", "today", "charge", "cancelBy", "button"]) assert(typeof io[f] === "string" && io[f].length > 0, `plans.json: introOffer.${f} missing`);
  // App Review 3.1.2(c): the billed price is at least as prominent as the free
  // week, so the trial button leads with the price.
  assert(io.button.startsWith("{price}"), "plans.json: introOffer.button must start with {price} (App Review 3.1.2(c))");
  assert(io.charge.includes("{date}") && io.charge.includes("{price}"), "plans.json: introOffer.charge must hold {date} and {price}");
  assert(io.cancelBy.includes("{date}"), "plans.json: introOffer.cancelBy must hold {date}");

  // App Store Connect price points above €100 end in .99 (e.g. 10499, 13999),
  // while display labels show calm whole euros (€105, €140). Accept either
  // the exact decimal amount or the rounded whole unit when within 1 minor unit.
  const hasAmountToken = (text, num) =>
    new RegExp(`(^|\\D)${String(num).replace(".", "\\.")}(\\D|$)`).test(text);
  const matchesAmount = (text, amountMinor) => {
    const exact = amountMinor / 100;
    if (hasAmountToken(text, exact)) return true;
    const rounded = Math.round(exact);
    return Math.abs(amountMinor - rounded * 100) <= 1 && hasAmountToken(text, rounded);
  };

  const priceIds = new Set();
  for (const pr of plans.prices) {
    assert(!priceIds.has(pr.id), `plans.json: duplicate price "${pr.id}"`);
    priceIds.add(pr.id);
    assert(/^com\.septena\.tasks\.sync\.[a-z]+$/.test(pr.productId), `plans.json: price ${pr.id} productId must start com.septena.tasks.sync.`);
    assert(Number.isInteger(pr.amountMinor) && pr.amountMinor > 0, `plans.json: price ${pr.id} amountMinor must be a positive integer`);
    assert(pr.currency === "EUR", `plans.json: price ${pr.id} currency must be EUR`);
    assert(["year", "month"].includes(pr.interval), `plans.json: price ${pr.id} unknown interval "${pr.interval}"`);
    assert(matchesAmount(pr.label, pr.amountMinor), `plans.json: price ${pr.id} label must state ${pr.amountMinor / 100}`);
  }
  assert(plans.prices.filter((x) => x.highlighted).length === 1, "plans.json: exactly one price must be highlighted");
  // Benefits (docs/PREMIUM_LANGUAGE.md): each states its plan's value, so the
  // words cannot drift from the server's plan table.
  const WORDS = { 1: "one", 2: "two", 3: "three", 365: "year" };
  for (const tier of ["plus", "pro"]) {
    const list = plans.benefits?.[tier];
    assert(Array.isArray(list) && list.length > 0, `plans.json: benefits.${tier} missing`);
    for (const b of list) {
      assert(b.id && b.icon && b.title && b.detail, `plans.json: benefits.${tier}.${b.id} needs id, icon, title, detail`);
      assert(b.icon in icons.icons, `plans.json: benefits.${tier}.${b.id} unknown icon "${b.icon}"`);
      if (!b.limit) continue;
      assert(b.limit in plans.limits[tier], `plans.json: benefits.${tier}.${b.id} unknown limit "${b.limit}"`);
      const v = plans.limits[tier][b.limit];
      const t = b.title.toLowerCase();
      if (v === null) assert(/no limit|every|all/.test(t), `plans.json: benefits.${tier}.${b.id} must say there is no limit`);
      else assert(t.includes(String(v)) || (WORDS[v] && t.includes(WORDS[v])), `plans.json: benefits.${tier}.${b.id} must state ${v}`);
    }
  }
  assert(/^https:\/\//.test(plans.compareURL ?? ""), "plans.json: compareURL must be an https URL");
  // ADR 0093: `onSale` names what a surface may sell (plan ids and the pass id).
  assert(Array.isArray(plans.onSale) && plans.onSale.length > 0, "plans.json: onSale must list what is on sale (ADR 0093)");
  for (const id of plans.onSale) assert(["plus", "pro", plans.pass?.id].includes(id), `plans.json: onSale names unknown offer "${id}"`);
  assert(plans.onSale.includes("plus"), "plans.json: Plus must be on sale (ADR 0093)");
  assert(!plans.onSale.includes(plans.pass?.id), "plans.json: the pass is not on sale (ADR 0093 §4)");
  // An upsell moment names the plan that answers it, so the paywall opens on
  // that plan. It may only name a plan that is on sale.
  for (const u of plans.upsells) assert(plans.onSale.includes(u.plan), `plans.json: upsell ${u.id} names plan "${u.plan}", which is not on sale`);
  // ADR 0093 §3: Pro is dormant with Plus's limits, so a Pro grant loses nothing.
  assert(JSON.stringify(plans.limits.pro) === JSON.stringify(plans.limits.plus), "plans.json: limits.pro must equal limits.plus (ADR 0093 §3)");
  // The yearly and monthly purchase buttons carry the store's price (ADR 0093 §6).
  for (const k of ["yearlyButton", "monthlyButton"]) assert(plans.paywall?.[k]?.includes("{price}"), `plans.json: paywall.${k} must hold {price}`);
  // ADR 0059: Pro's prices (dormant since ADR 0093) sit in the same
  // subscription group. They state the Pro level's amounts, and the products
  // sit under .sync.pro.
  const proLevel = plans.levels.find((l) => l.id === "pro");
  for (const pr of plans.proPrices ?? []) {
    assert(!priceIds.has(pr.id), `plans.json: duplicate price "${pr.id}"`);
    priceIds.add(pr.id);
    assert(/^com\.septena\.tasks\.sync\.pro\.[a-z]+$/.test(pr.productId), `plans.json: pro price ${pr.id} productId must start com.septena.tasks.sync.pro.`);
    assert(Number.isInteger(pr.amountMinor) && pr.amountMinor > 0, `plans.json: pro price ${pr.id} amountMinor must be a positive integer`);
    assert(pr.currency === "EUR", `plans.json: pro price ${pr.id} currency must be EUR`);
    assert(["year", "month"].includes(pr.interval), `plans.json: pro price ${pr.id} unknown interval "${pr.interval}"`);
    assert(matchesAmount(pr.label, pr.amountMinor), `plans.json: pro price ${pr.id} label must state ${pr.amountMinor / 100}`);
    assert(matchesAmount(proLevel.detail, pr.amountMinor), `plans.json: the pro level detail must state ${pr.amountMinor / 100}`);
  }
  assert(Array.isArray(plans.proPrices) && plans.proPrices.length > 0, "plans.json: proPrices missing (ADR 0059)");

  // ADR 0088 (supersedes ADR 0061): one-time Plus pass (Non-Consumable when years is null, Plus only).
  const pass = plans.pass;
  assert(pass && typeof pass === "object", "plans.json: pass missing (ADR 0088)");
  assert(!priceIds.has(pass.id), `plans.json: duplicate price "${pass.id}"`);
  priceIds.add(pass.id);
  assert(pass.plan === "plus", "plans.json: pass.plan must be plus (ADR 0088: no Pro single buy)");
  assert(/^com\.septena\.tasks\.sync\.plus\.[a-z0-9]+$/.test(pass.productId), `plans.json: pass productId "${pass.productId}" must start com.septena.tasks.sync.plus.`);
  assert(pass.years === null || (Number.isInteger(pass.years) && pass.years > 0), "plans.json: pass.years must be null or a positive integer");
  assert(Number.isInteger(pass.amountMinor) && pass.amountMinor > 0, "plans.json: pass.amountMinor must be a positive integer");
  assert(pass.currency === "EUR", "plans.json: pass.currency must be EUR");
  // Web checkout (#43): each price names its package in the RevenueCat
  // offering, which the Web Purchase Link pre-selects (`package_id`).
  const webPackages = new Set();
  for (const pr of [...plans.prices, ...plans.proPrices, pass]) {
    assert(typeof pr.webPackage === "string" && /^\$?[a-z0-9_]+$/.test(pr.webPackage), `plans.json: price ${pr.id} needs a webPackage (RevenueCat package id)`);
    assert(!webPackages.has(pr.webPackage), `plans.json: duplicate webPackage "${pr.webPackage}"`);
    webPackages.add(pr.webPackage);
  }
  for (const f of ["title", "detail", "label", "rateDetail", "action"]) assert(typeof pass[f] === "string" && pass[f].length > 0, `plans.json: pass.${f} missing`);
  assert(matchesAmount(pass.label, pass.amountMinor), `plans.json: pass.label must state ${pass.amountMinor / 100}`);

  assert(JSON.stringify(plans.levels.map((l) => l.id)) === JSON.stringify(PLAN_LEVELS), `plans.json: levels must be ${PLAN_LEVELS.join(", ")}`);
  assert(JSON.stringify(plans.cards.map((c) => c.id)) === JSON.stringify(PLAN_LEVELS), `plans.json: cards must be ${PLAN_LEVELS.join(", ")}`);
  // A card carries no status: `onSale` says which cards a surface shows (ADR 0093).
  assert(plans.cards.every((c) => c.status === undefined), "plans.json: plan cards carry no status (onSale decides what is shown)");
  assert(plans.cards.filter((c) => c.highlighted).length === 1, "plans.json: exactly one card must be highlighted");
  for (const k of ["seePlus", "success", "pending", "serverRetry", "failed", "ownedApple", "ownedWeb", "ownedGoogle", "ownedGrant", "ownedGrantPro", "ownedOtherAccount", "done"]) {
    assert(typeof plans.paywall?.[k] === "string" && plans.paywall[k].length > 0, `plans.json: paywall.${k} missing`);
  }
  // The free week is on yearly prices only (ADR 0091 §4), never monthly or
  // pay-once, and only on a plan that is on sale (ADR 0093).
  const yearly = new Set([...plans.prices, ...(plans.onSale.includes("pro") ? plans.proPrices : [])].filter((p) => p.interval === "year").map((p) => p.id));
  assert(Array.isArray(io.prices) && io.prices.length > 0 && io.prices.every((id) => yearly.has(id)), "plans.json: introOffer.prices must list yearly price ids only");
  for (const k of ["terms", "privacy"]) assert(/^https:\/\/[^\s]+$/.test(plans.legal?.[k] ?? ""), `plans.json: legal.${k} must be an https URL`);
  for (const c of plans.cards) assert(c.icon in icons.icons, `plans.json: card ${c.id} icon "${c.icon}" is not in icons.json`);

  const lim = plans.limits;
  const keys = Object.keys(lim.account).sort();
  for (const plan of PLAN_LIMIT_PLANS) {
    assert(JSON.stringify(Object.keys(lim[plan] ?? {}).sort()) === JSON.stringify(keys), `plans.json: limits.${plan} must have the same keys as limits.account`);
    for (const [k, v] of Object.entries(lim[plan])) {
      assert(v === null || typeof v === "boolean" || (Number.isInteger(v) && v >= 0), `plans.json: limits.${plan}.${k} must be null, a boolean or a non-negative integer`);
    }
  }

  // ADR 0091 §1: no device limit and no memory window on any plan. The keys
  // stay null so app versions that still read them see "no limit".
  for (const plan of PLAN_LIMIT_PLANS) {
    assert(lim[plan].devices === null, `plans.json: limits.${plan}.devices must be null (ADR 0091 §1: every plan syncs all devices)`);
    assert(lim[plan].memoryDays === null, `plans.json: limits.${plan}.memoryDays must be null (ADR 0091 §1: no memory window)`);
  }
  // ADR 0091 §1: the free account shares with one person; ADR 0092 §1: it adds no files.
  assert(lim.account.sharePeople >= 1, "plans.json: limits.account.sharePeople must be at least 1 (ADR 0091 §1)");
  assert(lim.account.attachmentsGB === 0, "plans.json: limits.account.attachmentsGB must be 0 (ADR 0092 §1)");

  const rowIds = new Set();
  for (const o of plans.outcomes) {
    assert(o.icon in icons.icons, `plans.json: outcome ${o.id} unknown icon "${o.icon}"`);
    for (const r of o.rows) {
      assert(!rowIds.has(r.id), `plans.json: duplicate row "${r.id}"`);
      rowIds.add(r.id);
      if (r.featureId !== undefined) assert(r.featureId in caps.capabilities, `plans.json: row ${r.id} unknown featureId "${r.featureId}"`);
      if (r.status !== undefined) assert(r.status === "planned", `plans.json: row ${r.id} status must be planned`);
      for (const lv of PLAN_LEVELS) {
        const c = r.cells?.[lv];
        assert(typeof c === "boolean" || (typeof c === "string" && c.length > 0), `plans.json: row ${r.id} cell ${lv} must be a boolean or text`);
      }
      if (r.limit !== undefined) {
        assert(r.limit in lim.account, `plans.json: row ${r.id} unknown limit "${r.limit}"`);
        // The copy states the number the server enforces.
        for (const plan of PLAN_LIMIT_PLANS) {
          const v = lim[plan][r.limit];
          const cell = r.cells[plan === "account" ? "free" : plan];
          if (Number.isInteger(v) && v > 0) {
            assert(typeof cell === "string" && new RegExp(`(^|\\D)${v}(\\D|$)`).test(cell), `plans.json: row ${r.id} ${plan} cell must state the limit ${v}`);
          }
        }
      }
    }
  }
  for (const id of plans.cardRows) assert(rowIds.has(id), `plans.json: cardRows names unknown row "${id}"`);
  assert(plans.fullApp?.title && plans.fullApp.points?.length > 0, "plans.json: fullApp needs title and points");
  for (const p of plans.fullApp.points) assert(p.id && p.title, "plans.json: every fullApp point needs an id and a title");
  // The site adds the importers to this line from import-sources.json. No plan copy names one.
  assert(plans.fullApp.points.some((p) => p.id === "import"), "plans.json: fullApp needs the import point");
  for (const [p, v] of stringsOf(plans, "plans")) for (const s of importSources.sources) assert(!v.includes(s.name), `plans.json: ${p} names ${s.name}; importers are listed only in import-sources.json`);
  // ADR 0077: local mode. Its moments answer with a free account, so they name no plan.
  const na = plans.noAccount;
  assert(na && typeof na === "object", "plans.json: noAccount missing (ADR 0077)");
  for (const f of ["title", "detail", "missing", "moveNote", "action", "signIn"]) assert(typeof na[f] === "string" && na[f].length > 0, `plans.json: noAccount.${f} missing`);
  assert(Array.isArray(na.upsells) && na.upsells.length > 0, "plans.json: noAccount.upsells missing");
  const naIds = new Set();
  for (const u of na.upsells) {
    assert(/^local_[a-z_]+$/.test(u.id ?? "") && !naIds.has(u.id), `plans.json: noAccount upsell "${u.id}" must start local_ and be unique`);
    naIds.add(u.id);
    assert(u.plan === undefined, `plans.json: noAccount upsell ${u.id} names no plan (ADR 0077: it offers a free account)`);
    assert(u.title && u.detail, `plans.json: noAccount upsell ${u.id} needs title and detail`);
  }
  for (const list of ["promises", "upsells"]) {
    const ids = new Set();
    for (const n of plans[list]) {
      assert(!ids.has(n.id), `plans.json: duplicate ${list} "${n.id}"`);
      ids.add(n.id);
      assert(n.title && n.detail, `plans.json: ${list} ${n.id} needs title and detail`);
    }
  }
}


export function swiftPlans(lines, bundle, ctx) {
  const { plans } = bundle;
  // 10. Plans and pricing (plans.json, ADR 0010 / ADR 0023). Limits are not
  // emitted: the app reads its limits from the server's plan table.
  const P = plans;
  const cellSwift = (c, row, lv) => (c === true ? ".included" : c === false ? ".notIncluded" : `.text(${L(c, row.cells, lv)})`);
  lines.push("/// One plan-comparison cell: a check, a dash, or text.");
  lines.push("enum RegistryPlanCell: Sendable, Hashable {");
  lines.push("  case included, notIncluded, text(String)");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryPlanPrice: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let productId: String");
  lines.push("  let amountMinor: Int");
  lines.push("  let currency: String");
  lines.push("  let interval: String");
  lines.push("  let highlighted: Bool");
  lines.push("  let label: String");
  lines.push("  let detail: String");
  lines.push("}");
  lines.push("");
  lines.push("/// One-time pass for Plus (ADR 0088).");
  lines.push("struct RegistryPlanPass: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let plan: String");
  lines.push("  let productId: String");
  lines.push("  let years: Int?");
  lines.push("  let amountMinor: Int");
  lines.push("  let currency: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  let label: String");
  lines.push("  let rateDetail: String");
  lines.push("  let action: String");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryPlanCard: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  /// Registry icon id (icons.json).");
  lines.push("  let icon: String");
  lines.push("  let detail: String");
  lines.push("  let footnote: String?");
  lines.push("  let highlighted: Bool");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryPlanRow: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let label: String");
  lines.push("  let planned: Bool");
  lines.push("  let free: RegistryPlanCell");
  lines.push("  let plus: RegistryPlanCell");
  lines.push("  let pro: RegistryPlanCell");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryPlanOutcome: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  let rows: [RegistryPlanRow]");
  lines.push("}");
  lines.push("");
  lines.push("/// One benefit of a paid plan (`benefits` in plans.json, docs/PREMIUM_LANGUAGE.md).");
  lines.push("struct RegistryPlanBenefit: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  /// Registry icon id (icons.json); drawn in a soft brand-tinted tile (`BenefitTile`).");
  lines.push("  let icon: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("}");
  lines.push("");
  lines.push("struct RegistryPlanNote: Sendable, Hashable, Identifiable {");
  lines.push("  let id: String");
  lines.push("  let title: String");
  lines.push("  let detail: String");
  lines.push("  /// For an upsell moment: the plan that answers it (`plus` or `pro`). The paywall opens on it.");
  lines.push("  var plan: String? = nil");
  lines.push("}");
  lines.push("");
  lines.push("/// Plans and pricing (`registry/plans.json`). The site's /pricing page reads the same file.");
  lines.push("enum RegistryPlans {");
  for (const f of ["name", "shortName", "proName", "headline", "subhead"]) lines.push(`  static var ${f}: String { ${L(P[f], P, f)} }`);
  lines.push(`  static let checkoutOpen = ${P.checkout.open}`);
  lines.push("  /// What a surface may sell (`onSale`, ADR 0093). Plus is always on sale; Pro and the pass are dormant when false.");
  lines.push(`  static let proOnSale = ${P.onSale.includes("pro")}`);
  lines.push(`  static let passOnSale = ${P.onSale.includes(P.pass.id)}`);
  lines.push(`  static var checkoutNotice: String { ${L(P.checkout.notice, P.checkout, "notice")} }`);
  lines.push(`  static var priceFootnote: String { ${L(P.priceFootnote, P, "priceFootnote")} }`);
  lines.push("  static var prices: [RegistryPlanPrice] { [");
  for (const pr of P.prices) lines.push(`    RegistryPlanPrice(id: ${swiftStr(pr.id)}, productId: ${swiftStr(pr.productId)}, amountMinor: ${pr.amountMinor}, currency: ${swiftStr(pr.currency)}, interval: ${swiftStr(pr.interval)}, highlighted: ${pr.highlighted}, label: ${L(pr.label, pr, "label")}, detail: ${L(pr.detail, pr, "detail")}),`);
  lines.push("  ] }");
  lines.push("  /// What Pro costs (ADR 0059): the higher level of the same subscription group. Dormant unless `proOnSale` (ADR 0093).");
  lines.push("  static var proPrices: [RegistryPlanPrice] { [");
  for (const pr of P.proPrices) lines.push(`    RegistryPlanPrice(id: ${swiftStr(pr.id)}, productId: ${swiftStr(pr.productId)}, amountMinor: ${pr.amountMinor}, currency: ${swiftStr(pr.currency)}, interval: ${swiftStr(pr.interval)}, highlighted: ${pr.highlighted}, label: ${L(pr.label, pr, "label")}, detail: ${L(pr.detail, pr, "detail")}),`);
  lines.push("  ] }");
  lines.push("  /// One-time Plus purchase (ADR 0088): Non-Consumable, Plus only. Dormant unless `passOnSale` (ADR 0093).");
  lines.push(`  static var pass: RegistryPlanPass { RegistryPlanPass(id: ${swiftStr(P.pass.id)}, plan: ${swiftStr(P.pass.plan)}, productId: ${swiftStr(P.pass.productId)}, years: ${P.pass.years === null ? "nil" : P.pass.years}, amountMinor: ${P.pass.amountMinor}, currency: ${swiftStr(P.pass.currency)}, title: ${L(P.pass.title, P.pass, "title")}, detail: ${L(P.pass.detail, P.pass, "detail")}, label: ${L(P.pass.label, P.pass, "label")}, rateDetail: ${L(P.pass.rateDetail, P.pass, "rateDetail")}, action: ${L(P.pass.action, P.pass, "action")}) }`);
  for (const tier of ["plus", "pro"]) {
    lines.push(`  static var ${tier}Benefits: [RegistryPlanBenefit] { [`);
    for (const b of P.benefits[tier]) lines.push(`    RegistryPlanBenefit(id: ${swiftStr(b.id)}, icon: ${swiftStr(b.icon)}, title: ${L(b.title, b, "title")}, detail: ${L(b.detail, b, "detail")}),`);
    lines.push("  ] }");
  }
  lines.push("  /// The full comparison of every plan, on the website.");
  lines.push(`  static let compareURL = URL(string: ${swiftStr(P.compareURL)})!`);
  lines.push("  /// The rows every plan card lists (`cardRows`), in order.");
  lines.push(`  static let cardRowIDs: [String] = [${P.cardRows.map(swiftStr).join(", ")}]`);
  lines.push("  static var cards: [RegistryPlanCard] { [");
  const cardSwift = (c) => `RegistryPlanCard(id: ${swiftStr(c.id)}, title: ${L(c.title, c, "title")}, icon: ${swiftStr(c.icon)}, detail: ${L(c.detail, c, "detail")}, footnote: ${LOpt(c.footnote, c, "footnote")}, highlighted: ${c.highlighted === true})`;
  for (const c of P.cards.filter((c) => c.id === "free" || P.onSale.includes(c.id))) lines.push(`    ${cardSwift(c)},`);
  lines.push("  ] }");
  lines.push("  /// The Pro card, for an account that has a Pro grant. Not on sale (ADR 0093).");
  lines.push(`  static var proCard: RegistryPlanCard { ${cardSwift(P.cards.find((c) => c.id === "pro"))} }`);
  lines.push("  static var outcomes: [RegistryPlanOutcome] { [");
  for (const o of P.outcomes) {
    const rows = o.rows.map((r) => `RegistryPlanRow(id: ${swiftStr(r.id)}, label: ${L(r.label, r, "label")}, planned: ${r.status === "planned"}, free: ${cellSwift(r.cells.free, r, "free")}, plus: ${cellSwift(r.cells.plus, r, "plus")}, pro: ${cellSwift(r.cells.pro, r, "pro")})`).join(",\n      ");
    lines.push(`    RegistryPlanOutcome(id: ${swiftStr(o.id)}, icon: ${swiftStr(o.icon)}, title: ${L(o.title, o, "title")}, detail: ${L(o.detail, o, "detail")}, rows: [\n      ${rows},\n    ]),`);
  }
  lines.push("  ] }");
  for (const list of ["promises", "upsells"]) {
    lines.push(`  static var ${list}: [RegistryPlanNote] { [`);
    for (const n of P[list]) lines.push(`    RegistryPlanNote(id: ${swiftStr(n.id)}, title: ${L(n.title, n, "title")}, detail: ${L(n.detail, n, "detail")}${n.plan ? `, plan: ${swiftStr(n.plan)}` : ""}),`);
    lines.push("  ] }");
  }
  // ADR 0077: local mode. Its moments offer a free account, never a plan.
  const NA = P.noAccount;
  lines.push("  /// Local mode (ADR 0077): no account on this device. Every moment opens the account step, not the paywall.");
  lines.push("  enum NoAccount {");
  for (const f of ["title", "detail", "missing", "moveNote", "action", "signIn"]) lines.push(`    static var ${f}: String { ${L(NA[f], NA, f)} }`);
  lines.push("    static var upsells: [RegistryPlanNote] { [");
  for (const n of NA.upsells) lines.push(`      RegistryPlanNote(id: ${swiftStr(n.id)}, title: ${L(n.title, n, "title")}, detail: ${L(n.detail, n, "detail")}),`);
  lines.push("    ] }");
  lines.push("    static func upsell(_ id: String) -> RegistryPlanNote? { upsells.first { $0.id == id } }");
  lines.push("  }");
  lines.push("  static func card(_ id: String) -> RegistryPlanCard? { cards.first { $0.id == id } }");
  lines.push("  static func upsell(_ id: String) -> RegistryPlanNote? { upsells.first { $0.id == id } }");
  lines.push("  /// The paywall's Terms of Use and Privacy Policy links (App Review 3.1.2).");
  lines.push(`  static let termsURL = URL(string: ${swiftStr(P.legal.terms)})!`);
  lines.push(`  static let privacyURL = URL(string: ${swiftStr(P.legal.privacy)})!`);
  lines.push("");
  lines.push("  enum Action {");
  for (const [k, v] of Object.entries(P.actions)) lines.push(`    static var ${k}: String { ${L(v, P.actions, k)} }`);
  lines.push("  }");
  lines.push("");
  lines.push("  enum Copy {");
  for (const [k, v] of Object.entries(P.labels)) lines.push(`    static var ${k}: String { ${L(v, P.labels, k)} }`);
  lines.push("  }");
  lines.push("");
  // Status and the Plus sheet's words (spec §7.1): a value with a
  // placeholder becomes a function taking it.
  for (const [name, block] of [["Status", P.status], ["Paywall", P.paywall]]) {
    lines.push(`  enum ${name} {`);
    for (const [k, v] of Object.entries(block)) {
      if (k === "l10nKeys") continue;
      if (/\{[a-zA-Z]/.test(v)) {
        const t = L10N.swiftTemplate(BY_KEY, block.l10nKeys?.[k] ?? v);
        lines.push(`    static func ${k}(${t.params}) -> String { ${t.body} }`);
      } else {
        lines.push(`    static var ${k}: String { ${L(v, block, k)} }`);
      }
    }
    lines.push("  }");
    if (name === "Status") lines.push("");
  }
  // ADR 0091 §4: the stores' free week on the yearly plans. The paywall shows
  // these lines only when the store says the person is eligible.
  const IO = P.introOffer;
  lines.push("");
  lines.push("  /// The free week the stores run on the yearly plans (ADR 0091 §4). Show it only when the store says the person is eligible.");
  lines.push("  enum IntroOffer {");
  lines.push(`    static let days = ${IO.days}`);
  lines.push(`    /// The price ids (\`prices\` / \`proPrices\`) that carry the free week: the yearly ones.`);
  lines.push(`    static let priceIDs: Set<String> = [${IO.prices.map(swiftStr).join(", ")}]`);
  for (const k of ["label", "action", "today", "charge", "cancelBy", "button"]) {
    const v = IO[k];
    if (/\{[a-zA-Z]/.test(v)) {
      const t = L10N.swiftTemplate(BY_KEY, v);
      lines.push(`    static func ${k}(${t.params}) -> String { ${t.body} }`);
    } else {
      lines.push(`    static var ${k}: String { ${L(v, IO, k)} }`);
    }
  }
  lines.push("  }");
  lines.push("}");
  lines.push("");
}
