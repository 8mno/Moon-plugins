// Turns a Discord webhook URL into the WEBHOOK_PARTS array src/00-header.js reads.
// This is NOT encryption, just enough that the URL isn't sitting in the file as plain text.
// Usage: node obfuscateWebhook.js 'https://discord.com/api/webhooks/123.../abc...'
var url = process.argv[2];
if (!url || !/^https:\/\/(discord|discordapp)\.com\/api(\/v\d+)?\/webhooks\/\d{5,25}\/[\w-]{20,}$/.test(url)) {
  console.error('Usage: node obfuscateWebhook.js <full discord webhook URL>'); process.exit(1);
}
var parts = Array.from(url).map(function (ch) { return ch.charCodeAt(0) ^ 73; });
console.log('  var WEBHOOK_PARTS = [' + parts.join(',') + '];');
