<script setup lang="ts">
	import type shaka from "shaka-player";
	import { computed, onBeforeUnmount, onMounted, ref } from "vue";
	import { refreshReviewAsset, reviewContextChanged, reviewErrorMessage, VideoReviewError } from "api/Video/VideoReviewController";
	import type { AssetSlot, VideoReviewAssetLink } from "api/Video/VideoReviewDto";

	interface PlaybackState {
		time: number;
		paused: boolean;
		rate: number;
	}

	const props = defineProps<{ videoId: number; partId: string; assetSlot: AssetSlot; reviewVersion: number; serverNow: number }>();
	const emit = defineEmits<{ invalidated: [message: string] }>();
	const media = ref<HTMLVideoElement>();
	const loading = ref(true);
	const error = ref("");
	const mode = ref<VideoReviewAssetLink["format"]>();
	const rate = ref(1);
	const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
	const tracks = ref<shaka.extern.Track[]>([]);
	const qualityId = ref(-1);
	const qualityOptions = computed(() => [
		{ label: "自动画质", value: -1 },
		...tracks.value.map(track => ({
			label: [track.height ? `${track.height}p` : "", track.bandwidth ? `${Math.round(track.bandwidth / 1000)} kbps` : ""].filter(Boolean).join(" · ") || `轨道 ${track.id}`,
			value: track.id,
		})),
	]);
	let player: shaka.Player | undefined;
	let destroyed = false;
	let retryUsed = false;
	let timer: number | undefined;
	let expiresAt: number | undefined;
	let pendingState: PlaybackState | undefined;

	function stopMedia() {
		window.clearTimeout(timer);
		const element = media.value;
		const instance = player;
		player = undefined;
		if (instance) void instance.destroy().catch(() => {});
		if (element) {
			element.pause();
			element.removeAttribute("src");
			element.load();
		}
	}

	function fail(message: string) {
		stopMedia();
		error.value = message;
	}

	function snapshot(element: HTMLVideoElement): PlaybackState {
		return pendingState ?? {
			time: Number.isFinite(element.currentTime) ? element.currentTime : 0,
			paused: element.paused,
			rate: rate.value,
		};
	}

	function restore(element: HTMLVideoElement, state: PlaybackState) {
		const duration = element.duration;
		if (state.time > 0) element.currentTime = Number.isFinite(duration) ? Math.min(state.time, duration) : state.time;
		element.playbackRate = state.rate;
		if (!state.paused) void element.play().catch(() => {});
	}

	function nativeLoaded() {
		if (destroyed || mode.value !== "mp4" || !media.value || !pendingState) return;
		restore(media.value, pendingState);
		pendingState = undefined;
	}

	function changeQuality(value: number) {
		qualityId.value = value;
		if (!player) return;
		const track = tracks.value.find(option => option.id === value);
		player.configure({ abr: { enabled: !track } });
		if (track) player.selectVariantTrack(track, true);
	}

	function handleStreamError(event: Event) {
		const detail = (event as CustomEvent<{ data?: unknown[] }>).detail;
		const denied = detail?.data?.includes(401) || detail?.data?.includes(403);
		playbackFailed(!!denied);
	}

	async function loadDash(element: HTMLVideoElement, signed: VideoReviewAssetLink, state: PlaybackState) {
		if (!player) {
			const shakaModule = (await import("shaka-player")).default;
			if (destroyed) return;
			shakaModule.polyfill.installAll();
			if (!shakaModule.Player.isBrowserSupported()) throw new VideoReviewError("DASH_UNSUPPORTED", "当前浏览器无法播放 DASH。");
			const instance = new shakaModule.Player();
			player = instance;
			instance.addEventListener("error", handleStreamError);
			await instance.attach(element);
		}
		if (destroyed || !player) return;
		await player.load(signed.link, state.time, "application/dash+xml");
		if (destroyed || !player) return;
		tracks.value = player.getVariantTracks();
		changeQuality(tracks.value.some(track => track.id === qualityId.value) ? qualityId.value : -1);
		restore(element, state);
		pendingState = undefined;
	}

	function scheduleRefresh() {
		window.clearTimeout(timer);
		if (!expiresAt || destroyed || expiresAt <= props.serverNow) return;
		const remaining = expiresAt - props.serverNow;
		const delay = remaining - Math.min(30000, remaining / 2);
		timer = window.setTimeout(() => void load(true), Math.min(2147483647, delay));
	}

	function canRetry(explicitDenial: boolean) {
		return !retryUsed && (explicitDenial || !!expiresAt && expiresAt - props.serverNow < 60000);
	}

	function playbackFailed(explicitDenial = false) {
		if (destroyed || loading.value || error.value) return;
		if (canRetry(explicitDenial)) {
			retryUsed = true;
			void load(true);
		} else
			fail("视频播放失败。请重试或检查转码状态。");
	}

	async function load(preserve = false) {
		const element = media.value;
		if (!element || destroyed) return;
		loading.value = true;
		error.value = "";
		window.clearTimeout(timer);
		let retry = false;
		try {
			const signed = await refreshReviewAsset(props.videoId, props.partId, props.assetSlot, props.reviewVersion);
			if (destroyed) return;
			const state = preserve ? snapshot(element) : { time: 0, paused: true, rate: rate.value };
			expiresAt = signed.expiresAt;
			mode.value = signed.format;
			pendingState = state;
			if (signed.format === "dash")
				await loadDash(element, signed, state);
			else {
				if (player) {
					await player.destroy();
					player = undefined;
					if (destroyed) return;
				}
				tracks.value = [];
				element.src = signed.link;
				element.load();
			}
			if (!destroyed) scheduleRefresh();
		} catch (cause) {
			if (destroyed) return;
			const denied = cause instanceof VideoReviewError && (cause.status === 401 || cause.status === 403);
			const changed = reviewContextChanged(cause) || denied;
			if (changed) {
				const message = reviewErrorMessage(cause);
				fail(message);
				emit("invalidated", message);
			} else {
				const streamError = cause as { data?: unknown[] };
				retry = canRetry(!!streamError.data?.includes(401) || !!streamError.data?.includes(403));
				if (retry) retryUsed = true;
				else fail(cause instanceof VideoReviewError ? reviewErrorMessage(cause) : "视频加载失败。请重试或检查转码状态。");
			}
		} finally {
			if (!destroyed) loading.value = false;
		}
		if (retry && !destroyed) void load(true);
	}

	function reload() {
		retryUsed = false;
		pendingState = undefined;
		void load();
	}

	function changeRate(value: number) {
		rate.value = value;
		if (media.value) media.value.playbackRate = value;
		if (pendingState) pendingState.rate = value;
	}

	function handleKeys(event: KeyboardEvent) {
		const element = media.value;
		if (!element || loading.value || !!error.value || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
		if (event.target !== event.currentTarget && event.target !== element) return;
		switch (event.key) {
			case " ":
				if (event.repeat) return;
				if (element.paused) void element.play().catch(() => {});
				else element.pause();
				break;
			case "ArrowLeft": element.currentTime = Math.max(element.currentTime - 5, 0); break;
			case "ArrowRight": element.currentTime = Math.min(element.currentTime + 5, Number.isFinite(element.duration) ? element.duration : Infinity); break;
			case "[": changeRate(rates[Math.max(0, rates.indexOf(rate.value) - 1)]); break;
			case "]": changeRate(rates[Math.min(rates.length - 1, rates.indexOf(rate.value) + 1)]); break;
			default: return;
		}
		event.preventDefault();
	}

	onMounted(() => void load());
	onBeforeUnmount(() => {
		destroyed = true;
		stopMedia();
	});
</script>

<template>
	<div tabindex="0" role="group" aria-label="审核播放器" @keydown="handleKeys">
		<div class="relative aspect-video overflow-hidden rounded bg-black">
			<video
				ref="media"
				class="h-full w-full"
				controls
				playsinline
				preload="metadata"
				aria-label="待审核视频"
				@loadedmetadata="nativeLoaded"
				@error="playbackFailed()"
				@playing="retryUsed = false"
			/>
			<div v-if="loading" class="pointer-events-none absolute inset-0 grid place-items-center bg-black/40">
				<NSpin size="small" />
			</div>
		</div>
		<NAlert v-if="error" type="error" class="mt-3">
			<NSpace align="center" :wrapItem="false">
				<span>{{ error }}</span>
				<NButton size="small" @click="reload">重新加载素材</NButton>
			</NSpace>
		</NAlert>
		<NSpace align="center" class="mt-3" :wrapItem="false">
			<NSelect
				aria-label="播放倍速"
				class="w-24"
				size="small"
				:value="rate"
				:options="rates.map(value => ({ label: `${value}×`, value }))"
				@update:value="changeRate"
			/>
			<NSelect
				v-if="mode === 'dash' && tracks.length"
				aria-label="画质"
				class="w-40"
				size="small"
				:value="qualityId"
				:options="qualityOptions"
				@update:value="changeQuality"
			/>
			<NText depth="3">空格播放/暂停 · ←/→ 跳转 5 秒 · [ / ] 调速</NText>
		</NSpace>
	</div>
</template>
