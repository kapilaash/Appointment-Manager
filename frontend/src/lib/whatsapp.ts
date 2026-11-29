/** Free WhatsApp click-to-chat links and the academy's message templates. */

export type TemplateValues = { client: string; date: string; time: string; coach: string; reference: string };

export function fillTemplate(template: string, values: TemplateValues) {
  return template.replace(
    /\{(client|date|time|coach|reference)\}/g,
    (_match, key: keyof TemplateValues) => values[key],
  );
}

/** https://wa.me/<number without +>?text=… opens WhatsApp (app or web) with the message ready to send. */
export function whatsappLink(phoneE164: string, message: string) {
  const digits = phoneE164.replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function telLink(phoneE164: string) {
  return `tel:${phoneE164.replace(/[^\d+]/g, '')}`;
}

/** Opens WhatsApp with the message ready and lets the sender pick the contact. */
export function whatsappShareLink(message: string) {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
