<script setup lang="ts">
	import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
	import { backendUri } from "api/tools/getCorrectUri";
	import { getUrlQuery } from "api/tools/url";

	type Danmaku = {
		id: number;
		time: number;
		text: string;
		color: string;
		mode: "rtl" | "ltr" | "top" | "bottom";
		fontSize: "small" | "medium" | "large";
		rainbow: boolean;
	};

	const props = defineProps<{ videoId: number; partId: string; time: number; playing: boolean; rate?: number }>();
	const comments = shallowRef<Danmaku[]>([]);
	const failed = ref(false);
	const lifetime = 5;
	let request: AbortController | undefined;

	function firstCommentAfter(time: number) {
		let start = 0;
		let end = comments.value.length;
		while (start < end) {
			const middle = Math.floor((start + end) / 2);
			if (comments.value[middle].time <= time) start = middle + 1;
			else end = middle;
		}
		return start;
	}

	const visibleComments = computed(() => {
		const end = firstCommentAfter(props.time);
		const start = Math.max(firstCommentAfter(props.time - lifetime), end - 12);
		return comments.value.slice(start, end).map(comment => {
			const fixed = comment.mode === "top" || comment.mode === "bottom";
			const age = (props.time - comment.time) / lifetime;
			const lane = 4 + comment.id % (fixed ? 3 : 5) * 12;
			const left = fixed ? 50 : (comment.mode === "rtl" ? 1 - age : age) * 100;
			const x = fixed ? -50 : (comment.mode === "rtl" ? -age : age - 1) * 100;
			return {
				...comment,
				style: {
					color: comment.color,
					top: comment.mode === "bottom" ? undefined : `${lane}%`,
					bottom: comment.mode === "bottom" ? `${lane}%` : undefined,
					left: `${left}%`,
					transform: `translateX(${x}%)`,
				},
			};
		});
	});

	async function loadComments() {
		if (!backendUri || request) return;
		const controller = new AbortController();
		request = controller;
		failed.value = false;
		try {
			const query = getUrlQuery({ videoId: props.videoId, partId: props.partId });
			const response = await fetch(`${backendUri}video/danmaku${query}`, { credentials: "include", signal: controller.signal });
			const payload = await response.json() as { success?: boolean; danmaku?: unknown };
			if (!response.ok || !payload?.success) throw new Error("无法读取弹幕");
			if (controller.signal.aborted || !Array.isArray(payload.danmaku)) return;
			comments.value = payload.danmaku.flatMap((item: unknown, id): Danmaku[] => {
				if (!item || typeof item !== "object") return [];
				const { time, text, color, mode, fontSize, enableRainbow } = item as Record<string, unknown>;
				if (typeof time !== "number" || !Number.isFinite(time) || time < 0 || typeof text !== "string" || !text.trim()) return [];
				return [{
					id, time, text,
					color: typeof color === "string" && /^(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(color) ? `#${color}` : "#fff",
					fontSize: fontSize === "small" || fontSize === "large" ? fontSize : "medium",
					mode: mode === "top" || mode === "bottom" || mode === "ltr" ? mode : "rtl",
					rainbow: enableRainbow === true,
				}];
			}).sort((left, right) => left.time - right.time);
		} catch {
			if (!controller.signal.aborted) failed.value = true;
		} finally {
			request = undefined;
		}
	}

	onMounted(loadComments);
	onBeforeUnmount(() => request?.abort());
</script>

<template>
	<div class="review-danmaku" :class="{ moving: playing }" :style="{ '--danmaku-transition': `${160 / Math.max(rate ?? 1, 0.25)}ms` }">
		<span
			v-for="comment in visibleComments"
			:key="comment.id"
			class="comment"
			:class="[comment.fontSize, { rainbow: comment.rainbow }]"
			:style="comment.style"
			aria-hidden="true"
		>{{ comment.text }}</span>
		<button v-if="failed" type="button" class="retry" @click.stop="loadComments">弹幕加载失败，重试</button>
	</div>
</template>

<style scoped>
	.review-danmaku {
		position: absolute;
		inset: 0;
		overflow: hidden;
		pointer-events: none;
	}

	.comment {
		position: absolute;
		font-size: 18px;
		font-weight: 600;
		white-space: nowrap;
		text-shadow: 0 1px 3px #000, 1px 0 #000, -1px 0 #000;
	}

	.moving .comment {
		transition: left var(--danmaku-transition) linear, transform var(--danmaku-transition) linear;
	}

	.comment.small { font-size: 15px; }
	.comment.large { font-size: 22px; }

	.rainbow {
		background: linear-gradient(90deg, #ff83ae, #8ed6ff);
		background-clip: text;
		-webkit-text-fill-color: transparent;
		text-shadow: none;
		filter: drop-shadow(0 1px 2px #000);
	}

	.retry {
		position: absolute;
		top: 8px;
		right: 8px;
		padding: 4px 8px;
		border-radius: 4px;
		background: rgb(0 0 0 / 75%);
		color: #fff;
		pointer-events: auto;
	}
</style>
