export default { external: [
  { key: 'order_received', title: 'Order received', body: 'Hello {{customer_name}}, we got your order {{order_number}} at {{store_name}}. The total is {{total}}.\nReply with the word yes and we will start preparing it.' },
  { key: 'preparing', title: 'Being prepared', body: 'Hello {{customer_name}}, we started preparing your order {{order_number}} at {{store_name}}. We will write to you when it goes out for delivery.' },
  { key: 'on_the_way', title: 'Order on the way', body: 'Hello {{customer_name}}, your order {{order_number}} from {{store_name}} is out for delivery.\nPlease have {{total}} ready when it arrives.' },
  { key: 'no_answer', title: 'No answer to our call', body: 'Hello {{customer_name}}, we tried to call you about your order {{order_number}} from {{store_name}}.\nWhat time suits you?' },
  { key: 'ask_rating', title: 'Ask for a rating', body: 'Hello {{customer_name}}, your order {{order_number}} from {{store_name}} has arrived. How was it?\nRate us here: {{rating_link}}\nIt takes a moment.' },
  { key: 'delivered', title: 'Thanks after delivery', body: 'Thank you {{customer_name}} for choosing {{store_name}}. If you need anything about your order, write to us here.' },
  { key: 'order_cancelled', title: 'Order cancelled', body: 'Hello {{customer_name}}, your order {{order_number}} from {{store_name}} was cancelled.\nReason: {{cancel_reason}}\nWe are glad to help you at any time.' },
  { key: 'order_returned', title: 'Order returned', body: 'Hello {{customer_name}}, your order {{order_number}} went back to {{store_name}}.\nReason: {{cancel_reason}}\nWe are glad to help you at any time.' },
  { key: 'track_order', title: 'Link to follow the order', body: 'Hello {{customer_name}}, follow your order {{order_number}} from {{store_name}} here:\n{{order_link}}\nThe page changes whenever the order does.' },
], internal: [
  { key: 'welcome', title: 'Welcome', body: 'Hello {{customer_name}}, this is {{store_name}}. How can I help you?' },
  { key: 'checking', title: 'Checking the order', body: 'I got your message about order {{order_number}}. I am checking it and will answer you here.' },
  { key: 'send_picture', title: 'Ask for a picture', body: 'Please send me a clear picture so I can help you faster.' },
  { key: 'anything_else', title: 'Before closing', body: 'Do you need anything else? If not, I will close this chat, and you can write here again whenever you like.' },
] };
