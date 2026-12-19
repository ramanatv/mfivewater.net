/*
  Page behaviour: the mobile menu, the plant tabs and the enquiry form.
  Everything here is an enhancement. With scripts off, the menu links, every
  plant panel and a plain email form are all still on the page.
  Loaded with defer, so the document is parsed before this runs.
*/
(function () {
  "use strict";

  const WIDE_LAYOUT = "(min-width: 52rem)";
  const ENQUIRY_FIELDS = ["name", "organisation", "contact", "interest", "flow", "message"];
  const STEP_BY_KEY = Object.freeze({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 });

  /** Close the mobile menu sheet once a link in it has been chosen. */
  function initNavMenu() {
    const menu = document.getElementById("nav-menu");
    if (!menu || typeof menu.hidePopover !== "function") {
      return;
    }
    const closeIfOpen = () => {
      if (menu.matches(":popover-open")) {
        menu.hidePopover();
      }
    };
    menu.addEventListener("click", (event) => {
      if (event.target.closest("a")) {
        closeIfOpen();
      }
    });
    // A sheet left open on a phone-width window must not float over the wide layout.
    window.matchMedia(WIDE_LAYOUT).addEventListener("change", (query) => {
      if (query.matches) {
        closeIfOpen();
      }
    });
  }

  /**
   * Upgrade a list of in-page links and their target sections to ARIA tabs.
   * @param {HTMLElement} root element carrying data-tabs
   */
  function initTabs(root) {
    const list = root.querySelector("[data-tablist]");
    const tabs = list ? Array.from(list.querySelectorAll("a.tab")) : [];
    const panels = tabs.map((tab) => document.getElementById(tab.hash.slice(1)));
    if (tabs.length === 0 || panels.some((panel) => panel === null)) {
      return;
    }

    list.setAttribute("role", "tablist");
    list.querySelectorAll("li").forEach((item) => item.setAttribute("role", "presentation"));
    tabs.forEach((tab, index) => {
      const panel = panels[index];
      tab.id = `${panel.id}-tab`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
    });

    const wide = window.matchMedia(WIDE_LAYOUT);
    const syncOrientation = () => {
      list.setAttribute("aria-orientation", wide.matches ? "vertical" : "horizontal");
    };
    syncOrientation();
    wide.addEventListener("change", syncOrientation);

    function select(index, options) {
      const { moveFocus = false, animate = true } = options || {};
      tabs.forEach((tab, tabIndex) => {
        const isSelected = tabIndex === index;
        tab.setAttribute("aria-selected", String(isSelected));
        tab.tabIndex = isSelected ? 0 : -1;
        panels[tabIndex].hidden = !isSelected;
        panels[tabIndex].classList.toggle("is-entering", isSelected && animate);
      });
      if (moveFocus) {
        tabs[index].focus({ preventScroll: true });
        tabs[index].scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }

    function indexFromHash() {
      return panels.findIndex((panel) => `#${panel.id}` === window.location.hash);
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", (event) => {
        event.preventDefault();
        select(index);
      });
      tab.addEventListener("keydown", (event) => {
        const lastIndex = tabs.length - 1;
        let target = -1;
        if (event.key in STEP_BY_KEY) {
          target = (index + STEP_BY_KEY[event.key] + tabs.length) % tabs.length;
        } else if (event.key === "Home") {
          target = 0;
        } else if (event.key === "End") {
          target = lastIndex;
        }
        if (target === -1) {
          return;
        }
        event.preventDefault();
        select(target, { moveFocus: true });
      });
    });

    window.addEventListener("hashchange", () => {
      const index = indexFromHash();
      if (index !== -1) {
        select(index);
      }
    });

    const linkedIndex = indexFromHash();
    select(Math.max(linkedIndex, 0), { animate: false });
    if (linkedIndex !== -1) {
      // The browser scrolled to the panel before the others were hidden above it.
      root.scrollIntoView({ behavior: "instant", block: "start" });
    }
  }

  /**
   * Validate the enquiry and hand it to WhatsApp or the visitor's email app.
   * @param {HTMLFormElement} form
   * @param {typeof window.MFiveEnquiry} enquiryApi
   */
  function initEnquiryForm(form, enquiryApi) {
    const status = form.querySelector(".enquiry__status");
    const whatsappButton = form.querySelector('button[value="whatsapp"]');

    // Scripts are running, so this code validates and WhatsApp becomes available.
    form.noValidate = true;
    if (whatsappButton) {
      whatsappButton.hidden = false;
    }

    /** Clear first, so a repeated message is announced again by screen readers. */
    function announce(message) {
      status.textContent = "";
      window.requestAnimationFrame(() => {
        status.textContent = message;
      });
    }

    function readEnquiry() {
      const data = new FormData(form);
      const raw = Object.fromEntries(ENQUIRY_FIELDS.map((field) => [field, data.get(field)]));
      return enquiryApi.normaliseEnquiry(raw);
    }

    function showFieldError(field, message) {
      const input = form.elements[field];
      const slot = document.getElementById(`enquiry-${field}-error`);
      if (!input || !slot) {
        return;
      }
      slot.textContent = message;
      slot.hidden = message === "";
      if (message === "") {
        input.removeAttribute("aria-invalid");
      } else {
        input.setAttribute("aria-invalid", "true");
      }
    }

    function showErrors(errors) {
      ENQUIRY_FIELDS.forEach((field) => showFieldError(field, errors[field] || ""));
    }

    function focusFirstInvalid() {
      const invalid = ENQUIRY_FIELDS.map((field) => form.elements[field]).find(
        (input) => input && input.getAttribute("aria-invalid") === "true"
      );
      if (invalid) {
        invalid.focus();
      }
    }

    function openWhatsApp(url) {
      const opened = window.open(url, "_blank");
      if (opened) {
        opened.opener = null;
      } else {
        window.location.href = url;
      }
    }

    form.addEventListener("input", (event) => {
      if (ENQUIRY_FIELDS.includes(event.target.name)) {
        showFieldError(event.target.name, "");
      }
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const enquiry = readEnquiry();
      const result = enquiryApi.validateEnquiry(enquiry);
      showErrors(result.errors);
      if (!result.isValid) {
        announce("Please check the marked fields and try again.");
        focusFirstInvalid();
        return;
      }

      const viaEmail = Boolean(event.submitter) && event.submitter.value === "email";
      try {
        if (viaEmail) {
          const fitted = enquiryApi.fitEnquiryToMailto(form.dataset.email, enquiry);
          window.location.href = enquiryApi.buildMailtoUrl(form.dataset.email, fitted);
          announce(
            fitted === enquiry
              ? "Opening your email app with the message ready to send."
              : "Your message is long, so the email holds the first part. Please add the rest before you send it."
          );
        } else {
          const message = enquiryApi.buildEnquiryMessage(enquiry);
          openWhatsApp(enquiryApi.buildWhatsAppUrl(form.dataset.whatsapp, message));
          announce("Opening WhatsApp with the message ready to send.");
        }
      } catch (error) {
        announce("Sorry, that did not open. Please call or email us using the details on this page.");
      }
    });
  }

  initNavMenu();
  document.querySelectorAll("[data-tabs]").forEach(initTabs);

  const enquiryForm = document.getElementById("enquiry");
  if (enquiryForm && window.MFiveEnquiry) {
    initEnquiryForm(enquiryForm, window.MFiveEnquiry);
  }
})();
