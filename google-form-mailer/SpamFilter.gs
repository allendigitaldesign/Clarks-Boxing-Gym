// Spam check for the website form mailer. doPost in Code.gs calls checkSpam_
// on every message after the _gotcha honeypot check.
//
// Nothing is deleted:
//   spam   -> saved to the "Spam" tab only, no email, and the bot still gets the
//             normal success reply so it can't tell it was caught
//   review -> emailed as normal with "[Check] " in front of the subject
//   ok     -> handled as before
//
// Built from the 32 messages logged Nov 5 to Nov 30, 2026. The 4 real ones
// (3 trial requests and a test) score 0. All 26 junk posts score 3 or more.
// The 2 sales pitches typed into the real form land in review. To see how
// every saved message would score, run testSpamFilterOnMessages from the
// editor and read the log.

var SPAM_TAB = "Spam";
var SPAM_SCORE = 3;   // this many points or more = spam
var REVIEW_SCORE = 1; // 1 or 2 points = review

// Domains that only ever sent lead-gen pitches. Any domain with "leadgen" in it counts too.
var BLOCKED_DOMAINS = ["ultraleadgeneration.com", "boostleadgen.com", "firstleadgen.com"];
// Add exact sender addresses here if one keeps getting through, e.g. "someone@example.com".
var BLOCKED_EMAILS = [];

// Wording of the "test your response time" lead-gen template.
var LEADGEN_PHRASES = /(if i were a (real |new )?(customer|buyer)|imagine i'?m a (customer|buyer)|picture i'?m a (new )?customer|call me back in the next \d+ min)/i;

// Bulk-marketing and data-list pitches (email campaigns, lead lists, opt-out footers).
var BULK_PHRASES = /(\bb2b\b|email campaigns?|decision[- ]makers?|csv export|rotating proxies|marketing lists?|email lists?|unsubscribe|opt[- ]out)/i;

// Sales pitches typed into the real form (website, app and marketing offers).
var PITCH_PHRASES = /(your business|free preview|website design|seo\b|google ranking|more (leads|members|customers|visitors)|free \d+-day pilot|per (student|seat|month)|dashboard|marketing agency|book a (call|demo))/i;

// subject: the subject line doPost uses (the site's own or the default)
// body:    the email body text, the "Name: ... / Phone: ... / Message: ..." lines
// returns  { level: "ok" | "review" | "spam", score: n, reasons: [...] }
function checkSpam_(subject, body) {
  var f = parseFields_(body);
  var name = (f["name"] || "").trim();
  var email = (f["email"] || "").trim().toLowerCase();
  var domain = email.split("@")[1] || "";
  var phoneDigits = (f["phone"] || "").replace(/\D/g, "");
  var message = f["message"] || "";
  var score = 0;
  var reasons = [];
  function add(points, why) { score += points; reasons.push(why + " (+" + points + ")"); }

  if (BLOCKED_EMAILS.indexOf(email) !== -1) add(5, "blocked sender");
  if (BLOCKED_DOMAINS.indexOf(domain) !== -1 || domain.indexOf("leadgen") !== -1) add(3, "lead-gen domain");
  if (LEADGEN_PHRASES.test(message)) add(3, "lead-gen template wording");

  // Bot names like "RobertLak" or "StevenFonee": one word, a 4+ letter first part, a
  // second capital, no space. Names like DeShawn, LaToya or McKenzie don't match.
  if (/^[A-Z][a-z]{3,}[A-Z][a-z]{2,}$/.test(name)) add(1, "bot-style name");

  // Long run of letters with no space, like keyboard mashing.
  if (/[A-Za-z]{18,}/.test(message.replace(/https?:\/\/\S+|\S+\.(com|net|org|app|io)\b/gi, ""))) add(2, "gibberish");

  // A US phone number is 10 digits, or 11 starting with 1.
  var usPhone = phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.charAt(0) === "1");
  if (phoneDigits && !usPhone) add(1, "not a US phone number");

  // The site's own page sets a subject like "Website: Free trial class request from ...".
  // Posts that skip the page arrive with the plain default.
  if (!subject || /^new website message$/i.test(String(subject).trim())) add(1, "sent without the site page");

  // Raw form posts include the submit button as a field.
  if ("submit" in f) add(1, "raw form post");

  if (/(https?:\/\/|www\.)/i.test(message)) add(1, "link in message");
  // Georgian, Cyrillic, Arabic, Hebrew, Greek, Armenian, Hindi, Thai, Chinese, Japanese, Korean.
  if (/[Ͱ-ۿऀ-ॿ฀-๿Ⴀ-ჿ぀-ヿ一-鿿가-힯]/.test(message)) add(1, "non-Latin script");
  if (PITCH_PHRASES.test(message)) add(1, "sales pitch wording");
  if (BULK_PHRASES.test(message)) add(2, "bulk-marketing wording");

  var level = score >= SPAM_SCORE ? "spam" : score >= REVIEW_SCORE ? "review" : "ok";
  return { level: level, score: score, reasons: reasons };
}

// Turns "Label: value" lines into { label: value }. Lines that don't start a
// new label are added to the one before (multi-line messages).
function parseFields_(body) {
  var out = {};
  var last = null;
  String(body || "").split(/\r?\n/).forEach(function (line) {
    var m = line.match(/^(Request|Name|Phone|email|Interested in|Message|submit):\s?(.*)$/i);
    if (m) {
      last = m[1].toLowerCase();
      out[last] = m[2];
    } else if (last) {
      out[last] += "\n" + line;
    }
  });
  return out;
}

// Saves a caught message to the Spam tab (made the first time it's needed).
// The leading ' keeps Sheets from reading visitor text as a formula.
function logSpam_(client, subject, message, verdict) {
  var book = SpreadsheetApp.getActive();
  var sheet = book.getSheetByName(SPAM_TAB);
  if (!sheet) {
    sheet = book.insertSheet(SPAM_TAB);
    sheet.appendRow(["Received", "Business", "Subject", "Message", "Score", "Why"]);
    sheet.setFrozenRows(1);
  }
  sheet.appendRow([new Date(), "'" + client.name, "'" + subject, "'" + message, verdict.score, verdict.reasons.join("; ")]);
}

// Run from the editor to see how every row on the Messages tab would score.
// It only writes to the log (View > Logs); it changes nothing in the sheet.
function testSpamFilterOnMessages() {
  var rows = SpreadsheetApp.getActive().getSheetByName(MESSAGES_TAB).getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var v = checkSpam_(rows[i][2], rows[i][3]);
    var who = (parseFields_(rows[i][3])["name"] || "").trim();
    Logger.log("Row " + (i + 1) + " " + v.level.toUpperCase() + " (" + v.score + ") " + who + " : " + v.reasons.join("; "));
  }
}
