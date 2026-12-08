// Reads the newest sign-in code for a seed guardian from the local mail sink.
// Only the loopback sink and the seed guardian mailboxes are allowed.
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(MAIL_URL)) {
  throw new Error('OTP polling requires a loopback mail sink');
}
if (!/^iconicedudev\+guardian\d@gmail\.com$/.test(GUARDIAN_EMAIL)) {
  throw new Error('OTP polling only reads the seed guardian mailboxes');
}
var search = json(
  http.get(
    MAIL_URL + '/api/v1/search?query=' + encodeURIComponent('to:' + GUARDIAN_EMAIL),
  ).body,
);
var messages = (search.messages || []).slice().sort(function (a, b) {
  return String(b.Created).localeCompare(String(a.Created));
});
// MARK_ONLY remembers the newest existing email, so only a fresh code is used.
if (typeof MARK_ONLY !== 'undefined' && MARK_ONLY === 'true') {
  output.lastMailId = messages[0] ? messages[0].ID : '';
} else {
  var message = messages.filter(function (item) {
    return item.ID !== output.lastMailId;
  })[0];
  if (!message) throw new Error('Waiting for the new local sign-in email');
  var detail = json(http.get(MAIL_URL + '/api/v1/message/' + message.ID).body);
  var match = String(detail.Text || '').match(/\b(\d{6})\b/);
  if (!match) throw new Error('Local sign-in email has no six-digit code');
  output.otp = match[1];
  output.lastMailId = message.ID;
}
