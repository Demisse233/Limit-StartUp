export function renderMembershipName(node, name, premium, language) {
  node.textContent = name;
  node.classList.toggle('premium-name', premium === true);
  if (premium !== true) return;

  const label = language === 'zh' ? '高级版会员' : 'Premium member';
  const text = document.createElement('span');
  text.className = 'premium-name-text';
  text.textContent = name;
  const badge = document.createElement('img');
  badge.className = 'premium-name-badge';
  badge.src = '/limitrss/plaza/membership-diamond.svg';
  badge.alt = label;
  node.replaceChildren(text, badge);
}
