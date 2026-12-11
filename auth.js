(() => {
  const cfg = window.APP_CONFIG || {};
  const message = document.getElementById("authMessage");
  const loginPanel = document.getElementById("loginPanel");
  const privateContent = document.getElementById("privateContent");
  const logoutButton = document.getElementById("logoutButton");
  const form = document.getElementById("loginForm");
  const ready = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_URL.includes("PASTE_") && !cfg.SUPABASE_ANON_KEY.includes("PASTE_");

  if (!ready || !window.supabase) {
    message.textContent = "Setup needed: add your Supabase Project URL and anon public key in app-config.js.";
    return;
  }

  const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const mainObjectUrls = [];
  const legalObjectUrls = [];
  let mainPageNodes = null;

  async function isApproved(user) {
    const { data, error } = await client.from("couple_members")
      .select("user_id").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    return !!data;
  }

  async function privateFile(path) {
    const { data, error } = await client.storage.from("couple-private").download(path);
    if (error) throw error;
    return data;
  }

  function clearLegalObjectUrls() {
    legalObjectUrls.forEach(url => URL.revokeObjectURL(url));
    legalObjectUrls.length = 0;
    document.querySelectorAll("[data-legal-style]").forEach(style => style.remove());
  }

  function rememberMainObjectUrl(url) {
    mainObjectUrls.push(url);
    return url;
  }

  async function legalAssetUrl(relativePath, baseDirectory = "site/legal/") {
    const clean = relativePath.split(/[?#]/)[0].trim();
    if (!clean || /^(data:|blob:|https?:|\/\/|#)/i.test(clean)) return relativePath;

    const parts = (baseDirectory + clean).split("/");
    const normalized = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") normalized.pop();
      else normalized.push(part);
    }

    const storagePath = normalized.join("/");
    const blob = await privateFile(storagePath);
    const url = URL.createObjectURL(blob);
    legalObjectUrls.push(url);
    return url;
  }

  async function rewriteCssAssetUrls(cssText, baseDirectory) {
    const matches = [...cssText.matchAll(/url\((\s*)(['"]?)([^)'"]+?)\2(\s*)\)/gi)];
    let result = cssText;

    for (const match of matches.reverse()) {
      const original = match[3].trim();
      if (!original || /^(data:|blob:|https?:|\/\/|#)/i.test(original)) continue;
      try {
        const replacement = await legalAssetUrl(original, baseDirectory);
        result = result.slice(0, match.index) + `url("${replacement}")` + result.slice(match.index + match[0].length);
      } catch (error) {
        console.warn("Could not load legal CSS asset:", original, error);
      }
    }
    return result;
  }

  // Open the requested private section after login.
  function scrollToRequestedSection() {
    const targetId = decodeURIComponent(window.location.hash.slice(1));
    if (!targetId) return;

    let attempts = 0;
    const checkAndScroll = () => {
      const target = document.getElementById(targetId);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      attempts++;
      if (attempts < 20) setTimeout(checkAndScroll, 250);
      else console.warn("Section not found:", targetId);
    };
    checkAndScroll();
  }

  async function showMainPage() {
    clearLegalObjectUrls();

    if (mainPageNodes) {
      privateContent.replaceChildren(...mainPageNodes);
    }

    privateContent.hidden = false;
    loginPanel.hidden = true;
    logoutButton.hidden = false;
    message.textContent = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function loadLegalPage(pageName) {
    clearLegalObjectUrls();

    const legalBlob = await privateFile("site/legal/" + pageName);
    const legalText = await legalBlob.text();
    const parsed = new DOMParser().parseFromString(legalText, "text/html");

    // Load local images, media, and other src-based assets from legal/assets/.
    for (const el of parsed.querySelectorAll("[src]")) {
      const raw = el.getAttribute("src") || "";
      if (!raw || /^(data:|blob:|https?:|\/\/|#)/i.test(raw)) continue;
      el.setAttribute("src", await legalAssetUrl(raw));
    }

    // Load local stylesheet links from the private Storage folder.
    for (const link of parsed.querySelectorAll('link[rel~="stylesheet"]')) {
      const href = link.getAttribute("href") || "";
      if (!href || /^(https?:|\/\/|data:)/i.test(href)) continue;

      try {
        const cssPath = href.split(/[?#]/)[0];
        const cssDirectory = cssPath.includes("/")
          ? "site/legal/" + cssPath.substring(0, cssPath.lastIndexOf("/") + 1)
          : "site/legal/";
        const cssBlob = await privateFile("site/legal/" + cssPath.replace(/^\.\//, ""));
        const cssText = await rewriteCssAssetUrls(await cssBlob.text(), cssDirectory);
        const style = document.createElement("style");
        style.dataset.legalStyle = "true";
        style.textContent = cssText;
        document.head.appendChild(style);
      } catch (error) {
        console.warn("Could not load legal stylesheet:", href, error);
      }
      link.remove();
    }

    // Apply CSS written directly inside <style> tags in the legal HTML.
    for (const oldStyle of parsed.querySelectorAll("style")) {
      const style = document.createElement("style");
      style.dataset.legalStyle = "true";
      style.textContent = await rewriteCssAssetUrls(oldStyle.textContent, "site/legal/");
      document.head.appendChild(style);
      oldStyle.remove();
    }

    // Do not execute scripts embedded in private legal HTML.
    parsed.querySelectorAll("script").forEach(script => script.remove());

    const backButton = document.createElement("button");
    backButton.type = "button";
    backButton.className = "legal-back-button";
    backButton.textContent = "← Back to Our Little World";
    backButton.addEventListener("click", showMainPage);

    const legalNodes = [...parsed.body.childNodes];
    privateContent.replaceChildren(backButton, ...legalNodes);
    privateContent.hidden = false;
    loginPanel.hidden = true;
    logoutButton.hidden = false;
    message.textContent = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function loadPrivateWorld() {
    message.textContent = "Opening your little world… 💗";
    const { data: { user } } = await client.auth.getUser();
    if (!user) return;
    if (!(await isApproved(user))) {
      await client.auth.signOut();
      throw new Error("This account is not on our two-person guest list.");
    }

    const htmlBlob = await privateFile("site/site.html");
    const htmlText = await htmlBlob.text();
    const parsed = new DOMParser().parseFromString(htmlText, "text/html");
    const nodes = [...parsed.body.children].filter(node => node.tagName !== "SCRIPT");

    // Fetch every image/audio file from the private bucket using the signed-in session.
    for (const node of nodes) {
      const assets = [];
      if (node.matches?.("[src]")) assets.push(node);
      assets.push(...(node.querySelectorAll ? node.querySelectorAll("[src]") : []));
      for (const el of assets) {
        const raw = el.getAttribute("src") || "";
        const path = raw.replace(/^\.?\//, "");
        if (!path.startsWith("images/") && !path.startsWith("music/")) continue;
        const blob = await privateFile(path);
        const url = URL.createObjectURL(blob);
        rememberMainObjectUrl(url);
        el.setAttribute("src", url);
      }
    }

    mainPageNodes = nodes;
    privateContent.replaceChildren(...nodes);
    privateContent.hidden = false;
    loginPanel.hidden = true;
    logoutButton.hidden = false;
    message.textContent = "";

    // Load the private website CSS after successful login.
    const cssBlob = await privateFile("site/style.css");
    const cssUrl = URL.createObjectURL(cssBlob);
    rememberMainObjectUrl(cssUrl);

    let privateStylesheet = document.getElementById("privateSiteStylesheet");
    if (!privateStylesheet) {
      privateStylesheet = document.createElement("link");
      privateStylesheet.id = "privateSiteStylesheet";
      privateStylesheet.rel = "stylesheet";
      document.head.appendChild(privateStylesheet);
    }
    privateStylesheet.href = cssUrl;

    // Load the original private application logic only after successful authentication.
    window.vasuSupabase = client;
    const appBlob = await privateFile("site/app.js");
    const appUrl = URL.createObjectURL(appBlob);
    rememberMainObjectUrl(appUrl);

    const script = document.createElement("script");
    script.src = appUrl;
    script.onload = () => {
      window.__vasuPrivateObjectUrls = mainObjectUrls;
      requestAnimationFrame(() => requestAnimationFrame(scrollToRequestedSection));
    };
    script.onerror = () => {
      message.textContent = "The private page script could not be loaded. Please refresh.";
    };
    document.body.appendChild(script);
  }

  // Handle Terms and Policy links from the injected main website.
  privateContent.addEventListener("click", async event => {
    const link = event.target.closest("a[href]");
    if (!link) return;

    const href = (link.getAttribute("href") || "").replace(/^\.\//, "");
    if (href !== "legal/terms.html" && href !== "legal/policy.html") return;

    event.preventDefault();
    try {
      await loadLegalPage(href.endsWith("terms.html") ? "terms.html" : "policy.html");
    } catch (error) {
      console.error("Legal page loading error:", error);
      message.textContent = "Unable to open legal page. Please try again.";
    }
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = document.getElementById("loginButton");
    button.disabled = true;
    message.textContent = "Checking your password…";
    try {
      const { error } = await client.auth.signInWithPassword({
        email: document.getElementById("email").value.trim(),
        password: document.getElementById("password").value
      });
      if (error) throw error;
      await loadPrivateWorld();
    } catch (error) {
      await client.auth.signOut();
      message.textContent = error.message || "Unable to sign in. Please try again.";
    } finally {
      button.disabled = false;
    }
  });

  logoutButton.addEventListener("click", async () => {
    await client.auth.signOut();
    clearLegalObjectUrls();
    privateContent.replaceChildren();
    privateContent.hidden = true;
    loginPanel.hidden = false;
    logoutButton.hidden = true;
    mainObjectUrls.forEach(URL.revokeObjectURL);
    mainObjectUrls.length = 0;
    window.__vasuPrivateObjectUrls = [];
    mainPageNodes = null;
    location.reload();
  });

  // Restore a valid existing session on refresh.
  client.auth.getSession().then(async ({ data }) => {
    if (data.session) {
      try { await loadPrivateWorld(); }
      catch (error) { message.textContent = error.message || "Please sign in again."; }
    }
  });
})();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js');
      console.log("Service worker registration successful:", registration.scope);
      console.log("Service worker states:", {
        active: registration.active?.state,
        waiting: registration.waiting?.state,
        installing: registration.installing?.state
      });
      const readyRegistration = await navigator.serviceWorker.ready;
      console.log("Service worker ready:", readyRegistration.scope);
      console.log(
        "Current page controller:",
        navigator.serviceWorker.controller?.scriptURL || "No controller yet"
      );
    } catch (error) {
      console.error("Service worker registration failed:", error);
    }
  });
}
