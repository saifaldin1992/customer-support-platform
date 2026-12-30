// Sends nothing to anyone: it keeps what would have been sent, for trying the service and for the tests.
export default () => { const box = []; return { id: 'pretend', needsAddress: true, box, async send(mail) { if (mail.to.email.endsWith('@fails.example')) throw new Error('pretend failure'); box.push(mail); } }; };
