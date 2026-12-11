package mailapi

// The pages are plain semantic HTML: Caddy's CSP allows no inline style.
const pageHead = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
`

const confirmPage = pageHead + `<title>Unsubscribe · todopia</title></head>
<body><main>
<h1>Stop the weekly report?</h1>
<p>No more weekly e-mails with your week in todopia. You can turn them back on in Settings.</p>
<form method="post" action="%ACTION%"><button type="submit">Unsubscribe</button></form>
</main></body></html>
`

const unsubscribedPage = pageHead + `<title>Unsubscribed · todopia</title></head>
<body><main>
<h1>You're unsubscribed</h1>
<p>No more weekly reports. You can turn them back on in Settings.</p>
<p>Dima, todopia</p>
</main></body></html>
`

const badLinkPage = pageHead + `<title>Link not valid · todopia</title></head>
<body><main>
<h1>This link is not valid</h1>
<p>Turn the weekly report off in Settings, or reply to any of my e-mails and I'll do it by hand.</p>
</main></body></html>
`

const failedPage = pageHead + `<title>Try again · todopia</title></head>
<body><main>
<h1>Something went wrong</h1>
<p>Please open the link again in a minute.</p>
</main></body></html>
`
