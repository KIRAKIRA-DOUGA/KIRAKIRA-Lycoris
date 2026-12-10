<script setup lang="ts">
	import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
	import { refreshReviewAsset, reviewContextChanged, reviewErrorMessage, VideoReviewError } from "api/Video/VideoReviewController";
	import type { AssetSlot, VideoReviewAssetLink } from "api/Video/VideoReviewDto";
	import {
		createPlaybackEngine, getPlaybackEngineKind, getPlaybackErrorReason, isRecoverablePlaybackError,
		type PlaybackEngine, type PlaybackMedia, type PlaybackTrack,
	} from "helpers/player";

	const props = defineProps<{ videoId: number; partId: string; assetSlot: AssetSlot; reviewVersion: number; serverNow: number }>();
	const emit = defineEmits<{ invalidated: [message: string] }>();

	const root = ref<HTMLElement>();
	const video = ref<HTMLVideoElement>();
	const canvas = ref<HTMLCanvasElement>();
	const canvasKey = ref(0);
	const engine = shallowRef<PlaybackEngine>();
	const playback = computed(() => engine.value?.media);
	const loading = ref(true);
	const error = ref("");
	const paused = ref(true);
	const currentTime = ref(0);
	const duration = ref(0);
	const seekPreview = ref<number>();
	const volume = ref(1);
	const muted = ref(false);
	const rate = ref(1);
	const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
	const tracks = shallowRef<PlaybackTrack[]>([]);
	const qualityId = ref(-1);
	const qualityOptions = computed(() => [
		{ label: "自动画质", value: -1 },
		...tracks.value.map(track => ({
			label: [track.height ? `${track.height}p` : "", track.bandwidth ? `${Math.round(track.bandwidth / 1000)} kbps` : ""].filter(Boolean).join(" · ") || `轨道 ${track.id}`,
			value: track.id,
		})),
	]);
	const playbackErrors = {
		unsupported: "当前浏览器不支持此视频格式或 AV1 软解。",
		network: "网络请求失败，请重试。",
		forbidden: "素材访问被拒绝（401/403）。",
		reclaimed: "此视频素材已回收。",
		manifest: "无法读取或解析播放清单。",
		media: "视频播放失败，请重试。",
	};

	let destroyed = false;
	let loadingAsset = false;
	let retryUsed = false;
	let timer: number | undefined;
	let expiresAt: number | undefined;
	let disposeListeners: (() => void) | undefined;
	let teardown: Promise<void> | undefined;
	let resume: { time: number; shouldPlay: boolean } | undefined;

	function updateProgress() {
		const media = playback.value;
		if (!media) return;
		currentTime.value = Number.isFinite(media.currentTime) ? media.currentTime : 0;
		duration.value = Number.isFinite(media.duration) ? media.duration : 0;
		paused.value = media.paused;
	}

	function markReady() {
		retryUsed = false;
		updateProgress();
	}

	function listenToPlayer(player: PlaybackEngine) {
		const media = player.media;
		const progressEvents = ["timeupdate", "durationchange", "play", "pause", "ended", "seeked"];
		const readyEvents = ["canplay", "loadedmetadata"];
		for (const event of progressEvents) media.addEventListener(event, updateProgress);
		for (const event of readyEvents) media.addEventListener(event, markReady);
		const offError = player.on("error", handlePlaybackError);
		const offTracks = player.on("trackschanged", updated => tracks.value = updated);
		disposeListeners = () => {
			for (const event of progressEvents) media.removeEventListener(event, updateProgress);
			for (const event of readyEvents) media.removeEventListener(event, markReady);
			offError();
			offTracks();
		};
	}

	function stopMedia() {
		window.clearTimeout(timer);
		const player = engine.value;
		if (!player) return;
		disposeListeners?.();
		disposeListeners = undefined;
		player.media.pause();
		engine.value = undefined;
		tracks.value = [];
		paused.value = true;
		if (player.kind === "soft") canvasKey.value++;
		teardown = player.destroy().catch(() => {});
	}

	function fail(cause: unknown) {
		if (!isRecoverablePlaybackError(cause)) stopMedia();
		const reason = getPlaybackErrorReason(cause);
		error.value = reason === "reclaimed" || reason === "forbidden" || !(cause instanceof VideoReviewError)
			? playbackErrors[reason]
			: reviewErrorMessage(cause);
		if (reviewContextChanged(cause)) emit("invalidated", error.value);
	}

	function snapshot(media?: PlaybackMedia) {
		return {
			time: currentTime.value,
			shouldPlay: media ? !media.paused && !media.ended : false,
		};
	}

	function changeQuality(value: number) {
		qualityId.value = value;
		const player = engine.value;
		if (!player) return;
		const track = tracks.value.find(option => option.id === value);
		player.setAutoQuality(!track);
		if (track) player.selectTrack(track, true);
	}

	async function loadSource(signed: VideoReviewAssetLink, state: ReturnType<typeof snapshot>) {
		const kind = await getPlaybackEngineKind(signed.link, signed.format);
		if (destroyed) return;
		if (engine.value && engine.value.kind !== kind) stopMedia();
		await teardown;
		await nextTick();
		if (destroyed || !video.value || !canvas.value) return;
		let player = engine.value;
		if (!player) {
			player = await createPlaybackEngine({ video: video.value, canvas: canvas.value }, { autoQuality: qualityId.value === -1 }, signed.link, signed.format);
			if (destroyed) {
				await player.destroy();
				return;
			}
			engine.value = player;
			listenToPlayer(player);
		}
		const media = player.media;
		media.pause();
		await player.load(signed.link, state.time);
		if (destroyed) return;
		media.playbackRate = rate.value;
		media.volume = volume.value;
		media.muted = muted.value;
		tracks.value = signed.format === "dash" ? player.getTracks() : [];
		changeQuality(tracks.value.some(track => track.id === qualityId.value) ? qualityId.value : -1);
		updateProgress();
		if (!state.shouldPlay) return;
		try {
			await media.play();
		} catch (cause) {
			if (!(cause instanceof DOMException && cause.name === "NotAllowedError")) throw cause;
		}
	}

	function scheduleRefresh() {
		window.clearTimeout(timer);
		if (!expiresAt || destroyed || expiresAt <= props.serverNow) return;
		const remaining = expiresAt - props.serverNow;
		const delay = remaining - Math.min(30000, remaining / 2);
		timer = window.setTimeout(() => void load(true), Math.min(2147483647, delay));
	}

	function canRetry(cause: unknown) {
		if (retryUsed || cause instanceof VideoReviewError) return false;
		const reason = getPlaybackErrorReason(cause);
		return reason === "forbidden" || reason === "network" && !!expiresAt && expiresAt - props.serverNow < 60000;
	}

	function handlePlaybackError(cause: unknown) {
		if (destroyed || loadingAsset || error.value || isRecoverablePlaybackError(cause)) return;
		if (canRetry(cause)) {
			retryUsed = true;
			void load(true);
		} else {
			resume = snapshot(playback.value);
			fail(cause);
		}
	}

	async function load(preserve = false, allowRetry = true) {
		if (destroyed || loadingAsset) return;
		loadingAsset = true;
		loading.value = true;
		error.value = "";
		seekPreview.value = undefined;
		window.clearTimeout(timer);
		let retry = false;
		try {
			const signed = await refreshReviewAsset(props.videoId, props.partId, props.assetSlot, props.reviewVersion);
			if (destroyed) return;
			resume = preserve ? resume ?? snapshot(playback.value) : { time: 0, shouldPlay: false };
			expiresAt = signed.expiresAt;
			await loadSource(signed, resume);
			resume = undefined;
			if (!destroyed) scheduleRefresh();
		} catch (cause) {
			if (destroyed) return;
			retry = allowRetry && canRetry(cause);
			if (retry) retryUsed = true;
			else fail(cause);
		} finally {
			loadingAsset = false;
			if (!destroyed) loading.value = false;
		}
		if (retry && !destroyed) void load(true, false);
	}

	function reload() {
		retryUsed = false;
		void load(true);
	}

	async function togglePlayback() {
		const media = playback.value;
		if (!media || loading.value) return;
		if (!media.paused) return media.pause();
		try {
			if (media.ended) media.currentTime = 0;
			await media.play();
		} catch (cause) {
			handlePlaybackError(cause);
		}
	}

	function seek(time: number) {
		if (playback.value && duration.value > 0) playback.value.currentTime = Math.min(Math.max(time, 0), duration.value);
		seekPreview.value = undefined;
		updateProgress();
	}

	function changeRate(value: number) {
		rate.value = value;
		if (playback.value) playback.value.playbackRate = value;
	}

	function changeVolume(value: number) {
		volume.value = value;
		muted.value = value === 0;
		if (playback.value) {
			playback.value.volume = value;
			playback.value.muted = muted.value;
		}
	}

	function toggleMute() {
		muted.value = !muted.value;
		if (playback.value) playback.value.muted = muted.value;
	}

	async function toggleFullscreen() {
		if (document.fullscreenElement) await document.exitFullscreen();
		else await root.value?.requestFullscreen?.();
	}

	function formatTime(value: number) {
		const time = Math.floor(value);
		return Math.floor(time / 60) + ":" + String(time % 60).padStart(2, "0");
	}

	function readSlider(event: Event) {
		return (event.target as HTMLInputElement).valueAsNumber;
	}

	function handleKeys(event: KeyboardEvent) {
		const media = playback.value;
		if (!media || loading.value || !!error.value || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
		if (event.target !== event.currentTarget && event.target !== video.value) return;
		switch (event.key) {
			case " ":
				if (event.repeat) return;
				void togglePlayback();
				break;
			case "ArrowLeft": seek(media.currentTime - 5); break;
			case "ArrowRight": seek(media.currentTime + 5); break;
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
	<div ref="root" class="review-player" tabindex="0" role="group" aria-label="审核播放器" @keydown="handleKeys">
		<div class="review-surface relative aspect-video overflow-hidden rounded bg-black">
			<video v-show="engine?.kind !== 'soft'" ref="video" class="h-full w-full object-contain" crossorigin="anonymous" playsinline preload="metadata" aria-label="待审核视频"></video>
			<canvas v-show="engine?.kind === 'soft'" :key="canvasKey" ref="canvas" class="h-full w-full object-contain" role="img" aria-label="待审核视频"></canvas>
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
		<input
			class="mt-3 w-full"
			type="range"
			aria-label="播放进度"
			:disabled="loading || !duration"
			min="0"
			:max="duration"
			step="0.01"
			:value="seekPreview ?? currentTime"
			@input="seekPreview = readSlider($event)"
			@change="seek(readSlider($event))"
		/>
		<NSpace align="center" class="mt-2">
			<NButton size="small" :disabled="loading || !playback" @click="togglePlayback">{{ paused ? "播放" : "暂停" }}</NButton>
			<NText depth="3">{{ formatTime(seekPreview ?? currentTime) }} / {{ formatTime(duration) }}</NText>
			<NButton size="small" :disabled="!playback" @click="toggleMute">{{ muted ? "取消静音" : "静音" }}</NButton>
			<input
				class="w-20"
				type="range"
				aria-label="音量"
				min="0"
				max="1"
				step="0.01"
				:value="muted ? 0 : volume"
				:disabled="!playback"
				@input="changeVolume(readSlider($event))"
			/>
			<NSelect
				aria-label="播放倍速"
				class="w-24"
				size="small"
				:value="rate"
				:options="rates.map(value => ({ label: `${value}×`, value }))"
				@update:value="changeRate"
			/>
			<NSelect
				v-if="tracks.length"
				aria-label="画质"
				class="w-40"
				size="small"
				:value="qualityId"
				:options="qualityOptions"
				@update:value="changeQuality"
			/>
			<NButton size="small" :disabled="!playback" @click="toggleFullscreen">全屏</NButton>
		</NSpace>
	</div>
</template>

<style scoped>
	.review-player:fullscreen {
		display: flex;
		flex-direction: column;
		padding: 1rem;
		background: var(--color-slate-950);
		color: white;
	}

	.review-player:fullscreen .review-surface {
		flex: 1;
		min-height: 0;
		aspect-ratio: auto;
	}
</style>
