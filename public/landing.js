(() => {
  // 已登录：顶栏显示用户名；按钮文案对所有人都是「马上免费生成」，不强制跳转。
  let token = null;
  let username = "";
  try { token = localStorage.getItem("token"); username = localStorage.getItem("username") || ""; } catch {}
  if (token) {
    const guest = document.getElementById("lpGuest");
    const user = document.getElementById("lpUser");
    const name = document.getElementById("lpUserName");
    if (guest) guest.hidden = true;
    if (user) user.hidden = false;
    if (name) name.textContent = username || "已登录";
  }

  // 手机底部浮动条：只在首屏按钮滚出视口后淡入，同屏永远只有一个按钮。
  const bar = document.getElementById("lpFloatBar");
  const heroCta = document.getElementById("lpHeroCta");
  if (bar && heroCta && "IntersectionObserver" in window) {
    const barLink = bar.querySelector("a");
    new IntersectionObserver((entries) => {
      const heroVisible = entries[entries.length - 1].isIntersecting;
      bar.classList.toggle("is-hidden", heroVisible);
      bar.setAttribute("aria-hidden", String(heroVisible));
      if (barLink) barLink.tabIndex = heroVisible ? -1 : 0;
    }, { threshold: 0, rootMargin: "-56px 0px 0px 0px" }).observe(heroCta); // 扣掉吸顶顶栏
  }
})();
