/*
  Enquiry helpers. The site has no server, so the form turns the visitor's
  answers into a ready-to-send WhatsApp or email message.
  Pure functions only: no DOM access here, so Node can test them.
  Loaded as a classic script so the page also works when opened from disk.
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.MFiveEnquiry = api;
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const FIELD_LIMITS = Object.freeze({
    name: 80,
    organisation: 120,
    contact: 80,
    interest: 80,
    flow: 12,
    message: 1200,
  });

  const MIN_NAME_LENGTH = 2;
  const MIN_MESSAGE_LENGTH = 10;
  const MIN_PHONE_DIGITS = 8;
  const MAX_PHONE_DIGITS = 15;
  const MIN_WHATSAPP_DIGITS = 10;
  const MAX_FLOW_KLD = 100000;
  // Some desktop mail apps cut off email links much longer than this.
  const MAX_MAILTO_URL_LENGTH = 1800;
  const SHORTENED_NOTE = "[Shortened to fit an email link. Please add the rest before sending.]";
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const PHONE_PATTERN = /^[+()\d\s.-]+$/;

  function cleanLine(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }

  function cleanMessage(value) {
    if (typeof value !== "string") {
      return "";
    }
    return value
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function normaliseEnquiry(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const cleaned = Object.keys(FIELD_LIMITS).reduce((result, field) => {
      const value = field === "message" ? cleanMessage(source[field]) : cleanLine(source[field]);
      return { ...result, [field]: value.slice(0, FIELD_LIMITS[field]) };
    }, {});
    return Object.freeze(cleaned);
  }

  function countDigits(value) {
    return value.replace(/\D/g, "").length;
  }

  function isPhoneNumber(value) {
    const digits = countDigits(value);
    return PHONE_PATTERN.test(value) && digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS;
  }

  function isEmail(value) {
    return EMAIL_PATTERN.test(value);
  }

  function isValidFlow(value) {
    if (!/^\d+(\.\d+)?$/.test(value)) {
      return false;
    }
    const flow = Number(value);
    return flow > 0 && flow <= MAX_FLOW_KLD;
  }

  function validateEnquiry(enquiry) {
    const errors = {};
    if (enquiry.name.length < MIN_NAME_LENGTH) {
      errors.name = "Please tell us your name.";
    }
    if (!isPhoneNumber(enquiry.contact) && !isEmail(enquiry.contact)) {
      errors.contact = "Please give a phone number or an email address we can reply to.";
    }
    if (enquiry.flow !== "" && !isValidFlow(enquiry.flow)) {
      errors.flow = "Please enter the flow as a number of kilolitres a day, or leave it blank.";
    }
    if (enquiry.message.length < MIN_MESSAGE_LENGTH) {
      errors.message = "Please add a sentence or two about your site.";
    }
    return { isValid: Object.keys(errors).length === 0, errors };
  }

  function buildEnquiryMessage(enquiry) {
    const details = [
      ["Name", enquiry.name],
      ["Organisation", enquiry.organisation],
      ["Contact", enquiry.contact],
      ["Interested in", enquiry.interest],
      ["Approximate flow", enquiry.flow === "" ? "" : `${enquiry.flow} KLD`],
    ]
      .filter(([, value]) => value !== "")
      .map(([label, value]) => `${label}: ${value}`);
    return ["Enquiry from mfivewater.com", ...details, "", enquiry.message].join("\n");
  }

  function buildWhatsAppUrl(number, message) {
    const digits = String(number).replace(/\D/g, "");
    if (digits.length < MIN_WHATSAPP_DIGITS || digits.length > MAX_PHONE_DIGITS) {
      throw new Error("The WhatsApp number must be a full international number.");
    }
    return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
  }

  function buildMailtoUrl(email, enquiry) {
    if (!isEmail(String(email))) {
      throw new Error("The enquiry email address is not a valid email address.");
    }
    const sender = [enquiry.name, enquiry.organisation].filter((part) => part !== "").join(", ");
    const subject = encodeURIComponent(`Enquiry from ${sender}`);
    const body = encodeURIComponent(buildEnquiryMessage(enquiry));
    return `mailto:${email}?subject=${subject}&body=${body}`;
  }

  function withShortenedMessage(enquiry, characters, keep) {
    const kept = characters.slice(0, keep).join("").trimEnd();
    return Object.freeze({ ...enquiry, message: `${kept}\n\n${SHORTENED_NOTE}`.trim() });
  }

  /**
   * Returns the enquiry unchanged if its email link is short enough, otherwise
   * a copy whose message is cut to the longest opening that fits, with a note.
   * Cuts between whole characters, never inside one.
   */
  function fitEnquiryToMailto(email, enquiry) {
    if (buildMailtoUrl(email, enquiry).length <= MAX_MAILTO_URL_LENGTH) {
      return enquiry;
    }
    const characters = Array.from(enquiry.message);
    let fits = 0;
    let tooLong = characters.length;
    while (fits < tooLong) {
      const middle = Math.ceil((fits + tooLong) / 2);
      const candidate = withShortenedMessage(enquiry, characters, middle);
      if (buildMailtoUrl(email, candidate).length <= MAX_MAILTO_URL_LENGTH) {
        fits = middle;
      } else {
        tooLong = middle - 1;
      }
    }
    return withShortenedMessage(enquiry, characters, fits);
  }

  return Object.freeze({
    normaliseEnquiry,
    validateEnquiry,
    buildEnquiryMessage,
    buildWhatsAppUrl,
    buildMailtoUrl,
    fitEnquiryToMailto,
  });
});
