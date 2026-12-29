import assert from "node:assert/strict";
import type { Browser } from "@earendil-works/pi-roam/v1/testing";

export async function stress(b: Browser) {
	const seed = 0x51deca7;
	let state = seed;
	const pick = (n: number) => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return (state >>> 0) % n;
	};
	const panel = 'section[aria-label="Sidechat"]';
	const question = `${panel} textarea`;
	const tab = `${panel} [role="tab"]`;
	const label = (name: string) => `${panel} [aria-label="${name}"]`;
	const query = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
	const count = (selector: string) => `document.querySelectorAll(${JSON.stringify(selector)}).length`;
	const at = (i: number) => `${tab}:nth-child(${i + 1})`;
	const select = (i: number) => b.click(at(i));
	const click = (name: string) => b.click(label(name));
	const remove = async () => {
		await click("Delete thread");
		await click("Confirm delete thread");
	};
	const ask = async (prompt: string) => {
		await b.type(question, prompt);
		await b.wait(`${query(label("Ask"))}?.disabled === false`);
		await b.enter();
	};
	const replies = `${query(label("Thread replies"))}.innerText`;
	const stop = label("Stop reply");
	const fork = label("Branch from this reply");
	const prefix = "The answer starts here.";
	const paused = async () => {
		await ask("Start a response that will not finish.");
		await b.wait(`${query(stop)} && ${replies}.includes(${JSON.stringify(prefix)})`);
	};
	const expected = [{ draft: "", turns: 2 }];
	let active = 0;
	let stage = "prepare anchor";
	const check = async () => {
		assert.deepEqual(
			await b.evaluate(`[${count(tab)}, ${query(`${at(active)}[aria-selected=true]`)} !== null,
			${query(question)}.value, ${count(fork)}]`),
			[expected.length, true, expected[active].draft, expected[active].turns],
		);
	};
	try {
		for (const turns of [1, 2]) {
			await ask("What colour is the example kite?");
			await b.wait(`${count(fork)} === ${turns}`);
		}
		for (let step = 0; step < 36; step++) {
			const op = pick(5);
			stage = `step ${step} op ${op} active ${active}`;
			if ((op === 0 || op === 1) && expected.length < 5) {
				if (op === 0) {
					await click("New thread");
				} else {
					await select(0);
					await b.click(fork);
				}
				active = expected.push({ draft: "", turns: op }) - 1;
			} else if (op === 2) {
				const text = ` draft-${step}`;
				await b.type(question, text);
				expected[active].draft += text;
			} else if (op === 3 && active !== 0) {
				await remove();
				expected.splice(active, 1);
				active = 0;
			} else if (op === 4) {
				await select(active);
				await b.evaluate(`${query(at(active))}.focus()`);
				const key = pick(2) ? "ArrowRight" : "ArrowLeft";
				await b.call("Input.dispatchKeyEvent", { type: "keyDown", key });
				await b.call("Input.dispatchKeyEvent", { type: "keyUp", key });
				active = (active + expected.length + (key === "ArrowRight" ? 1 : -1)) % expected.length;
			} else {
				active = pick(expected.length);
				await select(active);
			}
			await check();
		}
		stage = "start two paused replies";
		const first = expected.length;
		await click("New thread");
		await paused();
		await b.type(question, "Keep first draft.");
		await click("New thread");
		await paused();
		await b.type(question, "Delete second draft.");
		stage = "stop first without stopping second";
		await select(first);
		await b.click(stop);
		await b.wait(`${query(stop)} === null && ${replies}.includes("Reply stopped.")`);
		await select(first + 1);
		assert.equal(await b.evaluate(`${query(stop)} !== null && ${replies}.includes(${JSON.stringify(prefix)})`), true);
		assert.equal(await b.evaluate(`${query(question)}.value`), "Delete second draft.");
		stage = "delete second without altering first";
		await remove();
		await select(first);
		assert.equal(await b.evaluate(`${query(question)}.value`), "Keep first draft.");
		assert.equal(await b.evaluate(count(tab)), first + 1);
		assert.match(await b.evaluate<string>(replies), /Reply stopped\./);
		assert.equal(await b.evaluate(`${query(stop)} === null`), true);
	} catch (cause) {
		throw new Error(`Sidechat stress seed=0x${seed.toString(16)}: ${stage}`, { cause });
	}
}
