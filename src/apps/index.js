// The messaging apps the external section knows. To add one, write a file like the others and list it here.
//   id         short name, stored in the database
//   label      what people call it
//   address    { label, hint, clean(raw, config) -> the form we store, or null when it is not valid }
//   chatLink   (address, text) -> address that opens the chat
//   carriesText  true when the link puts the text in the message box; otherwise the person pastes it
//   profileLink  optional, a page to fall back on when the chat does not open
import whatsapp from './whatsapp.js';
import instagram from './instagram.js';
import messenger from './messenger.js';

export const builtInApps = [whatsapp, instagram, messenger];
