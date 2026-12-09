// Trade Guard FX background worker. Two jobs:
//
// 1. Open the side panel when you click the toolbar icon.
// 2. Make Trade Guard FX's own data requests identify themselves honestly.
//    Yahoo Finance answers 429 (rate limited) to requests that look like a
//    browser but carry no browser cookies, and serves plainly named clients
//    (tested Dec 2026). fetch() cannot set User-Agent, so a declarativeNetRequest
//    rule does it. The rule only matches requests this extension starts
//    (initiatorDomains = our own id), so your normal browsing of these sites
//    is untouched.

const UA_RULE_ID = 1;
const USER_AGENT = 'trade-guard-fx/1.0';
const DATA_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com', 'nfs.faireconomy.media'];

async function installUserAgentRule() {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [UA_RULE_ID],
    addRules: [{
      id: UA_RULE_ID,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'user-agent', operation: 'set', value: USER_AGENT }],
      },
      condition: {
        requestDomains: DATA_HOSTS,
        initiatorDomains: [chrome.runtime.id],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    }],
  });
}

function setup() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e) => console.error('side panel', e));
  installUserAgentRule().catch((e) => console.error('user-agent rule', e));
  chrome.action.setBadgeText({ text: '' }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);
