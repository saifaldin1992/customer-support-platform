// Your platform sends the mail itself, in its own look and from its own address. It hears of it as the event mail.due,
// signed and tried again like every other event. The service then needs no address of anyone: your platform knows its people by their ref.
export default () => ({ id: 'host', needsAddress: false, send: (mail, { emit }) => emit('mail.due', { to: { side: mail.to.side, ref: mail.to.ref }, conversationId: mail.conversationId, subject: mail.subject, text: mail.text, url: mail.url }) });
