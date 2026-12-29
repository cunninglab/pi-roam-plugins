import assert from "node:assert/strict";
import type { Browser } from "@earendil-works/pi-roam/v1/testing";

export async function openByKeyboard(browser: Browser, selector: string) {
	const measuring = process.env.SIDECHAT_TIMING === "1";
	if (measuring)
		await browser.evaluate(`document.addEventListener('keydown',()=>{
  const started=performance.now();
  function frame(){
    const box=document.querySelector('${selector}');
    if(box && box===document.activeElement && box.getBoundingClientRect().width>0){
      performance.measure('sidechat-open',{start:started,end:performance.now()});
    } else if(performance.now()-started<3000) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
 },{capture:true,once:true})`);
	await browser.call("Input.dispatchKeyEvent", {
		type: "keyDown",
		modifiers: 1,
		key: "/",
		code: "Slash",
		windowsVirtualKeyCode: 191,
	});
	await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key: "/", code: "Slash", windowsVirtualKeyCode: 191 });
	await browser.wait(`document.activeElement?.matches('${selector}')`);
	if (!measuring) return;
	const ms = await browser.evaluate<number>(
		`new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.getEntriesByName('sidechat-open')[0]?.duration??-1)))`,
	);
	assert.ok(ms > 0, "missing visible, focused Sidechat frame");
	return ms;
}
