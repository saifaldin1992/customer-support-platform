export default {
  customer: 'زبون',
  away: 'وصلتنا رسالتك. نحن خارج وقت الدوام الآن، ونرد عليك حين نفتح.',
  // the assistant
  hello: 'أهلاً بك. أنا المساعد الآلي في {store}. اختر ما تحتاجه، أو اكتب سؤالك.',
  orders: 'طلباتي', delivery: 'التوصيل', cancel: 'إلغاء طلب', problem: 'عندي مشكلة', human: 'أكلم موظفاً',
  your_orders: 'هذه طلباتك الأخيرة:', no_orders: 'لم أجد طلباً لك هنا. إن أردت أن يبحث لك شخص، اضغط «أكلم موظفاً».',
  which_cancel: 'أي طلب تريد إلغاءه؟', which_problem: 'في أي طلب المشكلة؟', which_answer: 'وجدت أكثر من جواب. أيها تقصد؟',
  missed: 'لم أفهم سؤالك. اختر من الأزرار، أو اكتبه بكلمات أخرى.',
  handed: 'حوّلتك إلى {store}. يجيبك شخص هنا.',
  handed_cancel: 'أخبرت {store} أنك تريد إلغاء الطلب {order}. لم يُلغَ بعد، ويجيبك شخص هنا.',
  handed_cancel_plain: 'أخبرت {store} أنك تريد الإلغاء. لم يُلغَ شيء بعد، ويجيبك شخص هنا.',
  handed_problem: 'حوّلت المشكلة إلى {store}. اكتب ما حدث أو أرسل صورة، ويجيبك شخص هنا.',
  forgotten: 'شكوى زبون حذف حسابه',
  // mail about a message that was not read
  mail_subject: 'رسالة جديدة من {from}', mail_customer: 'أهلاً بك. وصلتك رسالة من {from} ولم تفتحها بعد.', mail_staff: 'رسالة من {from} تنتظر في {store} منذ نصف ساعة.', mail_open: 'افتحها من هنا:',
  mail_why_customer: 'لا نكتب نص الرسالة في البريد حفاظاً على خصوصيتك.', mail_why_staff: 'لا نكتب نص الرسالة في البريد. تستطيع إيقاف هذا البريد من إعدادات الرسائل.',
  weak_rating: 'تقييم ضعيف: {score} من 5', new_customer: 'زبون جديد',
  // phone notifications: never what was written, only who and where
  push_hello: 'الإشعارات تعمل هنا', push_hello_body: 'ستصلك إشارة عند كل رسالة جديدة.', push_message: 'رسالة من {who}', push_assigned: 'أُسندت إليك محادثة {who}', push_escalated: '{store} صعّد محادثة',
  push_ticket: 'شكوى جديدة رقم {number}', push_ticket_yours: 'أُسندت إليك الشكوى {number}', push_ticket_late: 'الشكوى {number} تجاوزت موعدها', push_report: 'بلاغ جديد ينتظر مراجعتك', push_announcement: 'إعلان من المنصة', push_order: 'طلب {order}', push_external: 'الخارجية · {store}',
  // an order's state, and the line the customer gets when it changes
  state_new: 'جديد', state_preparing: 'قيد التجهيز', state_on_the_way: 'في الطريق', state_delivered: 'وصل', state_cancelled: 'ملغى', state_returned: 'راجع',
  order_new: 'سُجّل طلبك رقم {order} في {store}.', order_preparing: 'بدأ تجهيز طلبك رقم {order}.', order_on_the_way: 'طلبك رقم {order} في الطريق إليك.', order_delivered: 'وصلك طلبك رقم {order}. شكراً لثقتك بنا.',
  order_cancelled: 'أُلغي طلبك رقم {order}.', order_returned: 'رجع طلبك رقم {order} إلى {store}.', order_reason: 'السبب: {reason}', order_ask_why: 'اكتب لنا هنا إن أردت معرفة السبب.', order_total: 'المجموع: {total}', order_now: 'طلبك رقم {order} حالته الآن: {state}.',
  no_reason: 'اكتب لنا هنا إن أردت معرفته.', push_external_assigned: '{who}: صار من مسؤوليتك',
};
