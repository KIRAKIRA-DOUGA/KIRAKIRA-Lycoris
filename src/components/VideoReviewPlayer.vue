<script setup lang="ts">
	import { FullscreenExitRound, FullscreenRound, PauseRound, PlayArrowRound, ReplayRound, SpeedRound, VolumeDownRound, VolumeOffRound, VolumeUpRound } from "@vicons/material";
	import { useThemeVars } from "naive-ui";
	import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
	import { refreshReviewAsset, reviewContextChanged, reviewErrorMessage, VideoReviewError } from "api/Video/VideoReviewController";
	import type { AssetSlot, VideoReviewAssetLink } from "api/Video/VideoReviewDto";
	import {
		createPlaybackEngine, getPlaybackEngineKind, getPlaybackErrorReason, isRecoverablePlaybackError,
		type PlaybackEngine, type PlaybackMedia, type PlaybackTrack,
	} from "helpers/player";

	const props = defineProps<{
		videoId: number;
		partId: string;
		assetSlot: AssetSlot;
		reviewVersion: number;
		serverNow: number;
		tiers?: unknown;
	}>();
	const emit = defineEmits<{ invalidated: [message: string] }>();
	const theme = useThemeVars();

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
	const hoverTime = ref<number>();
	const hoverPercent = ref(0);
	const displayedTime = computed(() => seekPreview.value ?? currentTime.value);
	const tooltipTime = computed(() => seekPreview.value ?? hoverTime.value);
	const tooltipPercent = computed(() => seekPreview.value !== undefined ? percent(seekPreview.value) : hoverPercent.value);
	const showRemainingTime = ref(false);
	const showHours = computed(() => duration.value >= 3600);
	const buffered = shallowRef<{ start: number; end: number }[]>([]);
	const volume = ref(1);
	const muted = ref(false);
	const volumePercent = computed(() => muted.value ? 0 : Math.round(volume.value * 100));
	const fullscreen = ref(false);
	const rate = ref(1);
	const rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4];
	const preservesPitch = ref(false);
	const format = ref<VideoReviewAssetLink["format"]>();
	const tracks = shallowRef<PlaybackTrack[]>([]);
	const selectedTrack = shallowRef<PlaybackTrack>();
	const qualityMenu = ref(false);
	const speedMenu = ref(false);
	const disabled = computed(() => loading.value || !!error.value || !playback.value);
	const shortEdge = ({ width, height }: PlaybackTrack) => width && height ? Math.min(width, height) : height;
	const selectedHeight = computed(() => tracks.value.length && selectedTrack.value ? shortEdge(selectedTrack.value) : undefined);
	const qualityItems = computed(() => {
		if (format.value === "mp4") return [];
		const ready = tracks.value.map(track => ({ key: `track-${track.id}`, height: shortEdge(track), track }));
		const readyHeights = new Set(ready.map(item => item.height));
		const items: { key: string; height?: number; track?: PlaybackTrack }[] = [...ready];
		const tierEntries = props.tiers && typeof props.tiers === "object" && !Array.isArray(props.tiers) ? Object.entries(props.tiers) : [];
		for (const [tier, state] of tierEntries) {
			if (state !== "queued" && state !== "processing") continue;
			if (!/^[1-9]\d*p$/.test(tier)) continue;
			const height = Number.parseInt(tier, 10);
			if (!readyHeights.has(height)) items.push({ key: tier, height });
		}
		return items.sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
	});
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

	function percent(time: number) {
		return duration.value > 0 ? Math.min(Math.max(time / duration.value, 0), 1) * 100 : 0;
	}

	function updateTimelineHover(event: PointerEvent) {
		if (disabled.value || !duration.value) return;
		const timeline = event.currentTarget as HTMLElement;
		const rect = timeline.getBoundingClientRect();
		const inset = 6;
		const trackWidth = Math.max(rect.width - inset * 2, 1);
		const ratio = Math.min(Math.max((event.clientX - rect.left - inset) / trackWidth, 0), 1);
		hoverPercent.value = ratio * 100;
		hoverTime.value = ratio * duration.value;
	}

	function clearTimelineHover() {
		hoverTime.value = undefined;
	}

	function updateBuffered() {
		const ranges = playback.value?.buffered;
		buffered.value = ranges ? Array.from({ length: ranges.length }, (_, index) => ({
			start: ranges.start(index),
			end: ranges.end(index),
		})) : [];
	}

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
		media.addEventListener("progress", updateBuffered);
		media.addEventListener("seeked", updateBuffered);
		const offError = player.on("error", handlePlaybackError);
		const offTracks = player.on("trackschanged", updated => {
			if (format.value === "dash") tracks.value = updated;
		});
		disposeListeners = () => {
			for (const event of progressEvents) media.removeEventListener(event, updateProgress);
			for (const event of readyEvents) media.removeEventListener(event, markReady);
			media.removeEventListener("progress", updateBuffered);
			media.removeEventListener("seeked", updateBuffered);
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
		buffered.value = [];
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

	function changeQuality(track?: PlaybackTrack) {
		if (!track || disabled.value) return;
		if (selectedTrack.value?.id !== track.id) engine.value?.selectTrack(track, true);
		selectedTrack.value = track;
		qualityMenu.value = false;
	}

	async function loadSource(signed: VideoReviewAssetLink, state: ReturnType<typeof snapshot>) {
		const previousTrack = selectedTrack.value;
		format.value = signed.format;
		buffered.value = [];
		const kind = await getPlaybackEngineKind(signed.link, signed.format);
		if (destroyed) return;
		if (engine.value && engine.value.kind !== kind) stopMedia();
		await teardown;
		await nextTick();
		if (destroyed || !video.value || !canvas.value) return;
		let player = engine.value;
		if (!player) {
			player = await createPlaybackEngine({ video: video.value, canvas: canvas.value }, { autoQuality: false }, signed.link, signed.format);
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
		media.preservesPitch = preservesPitch.value;
		media.volume = volume.value;
		media.muted = muted.value;
		tracks.value = signed.format === "dash" ? player.getTracks() : [];
		const sameHeight = previousTrack ? tracks.value.filter(track => shortEdge(track) === shortEdge(previousTrack)) : [];
		const selected = sameHeight.find(track => track.bandwidth === previousTrack?.bandwidth)
			?? sameHeight.find(track => track.id === previousTrack?.id)
			?? sameHeight[0] ?? tracks.value.find(track => track.active) ?? tracks.value[0];
		selectedTrack.value = selected;
		if (selected && !selected.active) player.selectTrack(selected, true);
		updateProgress();
		updateBuffered();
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
		qualityMenu.value = false;
		speedMenu.value = false;
		seekPreview.value = undefined;
		hoverTime.value = undefined;
		if (!preserve) showRemainingTime.value = false;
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
		if (!media || disabled.value) return;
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

	function changePitch(value: boolean) {
		preservesPitch.value = value;
		if (playback.value) playback.value.preservesPitch = value;
	}

	function changeVolume(value: number) {
		volume.value = value;
		muted.value = value === 0;
		if (playback.value) {
			playback.value.volume = value;
			playback.value.muted = muted.value;
		}
	}

	function toggleMute(event: MouseEvent) {
		(event.currentTarget as HTMLElement).focus({ preventScroll: true });
		if (muted.value || volume.value === 0) {
			muted.value = false;
			if (volume.value === 0) volume.value = 1;
		} else muted.value = true;
		if (playback.value) {
			playback.value.volume = volume.value;
			playback.value.muted = muted.value;
		}
	}

	async function toggleFullscreen() {
		if (fullscreen.value) await document.exitFullscreen();
		else await root.value?.requestFullscreen?.();
	}

	function updateFullscreen() {
		fullscreen.value = document.fullscreenElement === root.value;
	}

	function formatTime(value: number, forceHours = false) {
		const totalSeconds = Number.isFinite(value) ? Math.floor(Math.max(value, 0)) : 0;
		const hours = Math.floor(totalSeconds / 3600);
		const minutes = String(Math.floor(totalSeconds / 60) % 60).padStart(2, "0");
		const seconds = String(totalSeconds % 60).padStart(2, "0");
		return forceHours || hours > 0
			? `${String(hours).padStart(2, "0")}:${minutes}:${seconds}`
			: `${minutes}:${seconds}`;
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

	onMounted(() => {
		document.addEventListener("fullscreenchange", updateFullscreen);
		void load();
	});
	onBeforeUnmount(() => {
		document.removeEventListener("fullscreenchange", updateFullscreen);
		destroyed = true;
		stopMedia();
	});
</script>

<template>
	<div
		ref="root"
		class="review-player"
		:style="{
			'--player-accent': theme.primaryColor,
			'--player-accent-hover': theme.primaryColorHover,
			'--player-panel': theme.cardColor,
			'--player-popover': theme.popoverColor,
			'--player-line': theme.dividerColor,
			'--player-text-strong': theme.textColor1,
			'--player-text': theme.textColor2,
			'--player-text-muted': theme.textColor3,
			'--player-shadow': theme.boxShadow2,
		}"
		tabindex="0"
		role="group"
		aria-label="审核播放器"
		@keydown="handleKeys"
	>
		<div class="review-surface relative aspect-video overflow-hidden bg-black" :aria-busy="loading">
			<video
				v-show="engine?.kind !== 'soft'"
				ref="video"
				class="h-full w-full object-contain"
				:class="{ 'cursor-pointer': !disabled }"
				crossorigin="anonymous"
				playsinline
				preload="metadata"
				aria-label="待审核视频"
				@click="togglePlayback"
				@dblclick="toggleFullscreen"
			></video>
			<canvas
				v-show="engine?.kind === 'soft'"
				:key="canvasKey"
				ref="canvas"
				class="h-full w-full object-contain"
				:class="{ 'cursor-pointer': !disabled }"
				role="img"
				aria-label="待审核视频"
				@click="togglePlayback"
				@dblclick="toggleFullscreen"
			></canvas>
			<div v-if="error" class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 p-4 text-center text-white backdrop-blur-xs">
				<span role="alert" class="text-sm">{{ error }}</span>
				<NButton size="small" type="primary" @click="reload">重新加载素材</NButton>
			</div>
			<div v-else-if="loading" class="pointer-events-none absolute inset-0 grid place-items-center bg-black/45 backdrop-blur-[1px]" role="status" aria-label="正在加载视频">
				<NSpin size="small" />
			</div>
		</div>
		<div class="review-controls" role="group" aria-label="播放控制">
			<NButton quaternary circle size="small" :disabled :aria-label="paused ? '播放' : '暂停'" :title="paused ? '播放' : '暂停'" @click="togglePlayback">
				<template #icon>
					<ReplayRound v-if="playback?.ended" />
					<PlayArrowRound v-else-if="paused" />
					<PauseRound v-else />
				</template>
			</NButton>
			<div
				class="timeline"
				@pointerenter="updateTimelineHover"
				@pointermove="updateTimelineHover"
				@pointerleave="clearTimelineHover"
			>
				<div v-if="tooltipTime !== undefined && !disabled && duration > 0" class="seek-tooltip" :style="{ left: `clamp(24px, ${tooltipPercent}%, calc(100% - 24px))` }" aria-hidden="true">
					{{ formatTime(tooltipTime, showHours) }}
				</div>
				<div class="seek-track" aria-hidden="true">
					<span v-for="({ start, end }, index) in buffered" :key="index" class="buffered" :style="{ left: `${percent(start)}%`, width: `${percent(end) - percent(start)}%` }"></span>
					<span class="played" :style="{ width: `${percent(displayedTime)}%` }"></span>
				</div>
				<input
					class="seek-input"
					type="range"
					aria-label="播放进度"
					:aria-valuetext="formatTime(displayedTime, showHours)"
					:disabled="disabled || !duration"
					min="0"
					:max="duration"
					step="0.01"
					:value="displayedTime"
					@input="seekPreview = readSlider($event)"
					@change="seek(readSlider($event))"
				/>
			</div>
			<div class="transport-actions">
				<NButton quaternary size="tiny" class="time-label" :disabled title="切换已播放和剩余时间" @click="showRemainingTime = !showRemainingTime">
					<span class="time-current">{{ showRemainingTime ? `−${formatTime(Math.max(duration - displayedTime, 0), showHours)}` : formatTime(displayedTime, showHours) }}</span>
					<span class="time-divider" aria-hidden="true">/</span>
					<span class="time-duration">{{ formatTime(duration, showHours) }}</span>
				</NButton>
				<NPopover v-if="qualityItems.length" v-model:show="qualityMenu" trigger="click" placement="top-end" :to="false" :showArrow="false">
					<template #trigger>
						<NButton quaternary size="tiny" class="quality-trigger" :disabled="loading || !!error && !qualityItems.some(item => !item.track)" aria-label="画质" :aria-expanded="qualityMenu">
							{{ selectedHeight ? `${selectedHeight}P` : "画质" }}
						</NButton>
					</template>
					<div class="quality-options" role="group" aria-label="画质档位">
						<NButton
							v-for="item in qualityItems"
							:key="item.key"
							quaternary
							size="small"
							:type="item.track && item.track.id === selectedTrack?.id ? 'primary' : 'default'"
							:aria-pressed="item.track ? item.track.id === selectedTrack?.id : undefined"
							:disabled="!item.track || disabled"
							@click="changeQuality(item.track)"
						>
							<span class="quality-option">
								<span>{{ item.height ? `${item.height}P` : `轨道 ${item.track?.id}` }}</span>
								<span v-if="!item.track">Transcoding..</span>
								<span v-else-if="item.track.videoBandwidth || item.track.bandwidth">{{ Math.round((item.track.videoBandwidth || item.track.bandwidth) / 1000) }} Kbps</span>
							</span>
						</NButton>
					</div>
				</NPopover>
				<NPopover v-model:show="speedMenu" trigger="click" placement="top-end" :to="false" :showArrow="false">
					<template #trigger>
						<NButton
							quaternary
							:circle="rate === 1"
							:size="rate === 1 ? 'small' : 'tiny'"
							:class="{ 'speed-trigger': rate !== 1 }"
							:type="rate === 1 ? 'default' : 'primary'"
							:disabled
							aria-label="播放倍速"
							:aria-expanded="speedMenu"
							:title="`播放倍速 ${rate}×`"
						>
							<template v-if="rate === 1" #icon><SpeedRound /></template>
							<span v-if="rate !== 1">{{ rate }}×</span>
						</NButton>
					</template>
					<div class="rate-options" role="group" aria-label="倍速档位">
						<NButton
							v-for="speed in rates"
							:key="speed"
							quaternary
							size="small"
							:type="speed === rate ? 'primary' : 'default'"
							:aria-pressed="speed === rate"
							@click="changeRate(speed); speedMenu = false"
						>{{ speed }}×</NButton>
					</div>
					<div v-if="engine?.kind === 'shaka'" class="pitch-option">
						<span>变速时保持音调</span>
						<NSwitch size="small" :value="preservesPitch" aria-label="变速时保持音调" @update:value="changePitch" />
					</div>
				</NPopover>
				<div class="volume">
					<NButton quaternary circle size="small" :disabled :aria-pressed="muted || volume === 0" :aria-label="muted || volume === 0 ? '取消静音' : '静音'" :title="muted || volume === 0 ? '取消静音' : '静音'" @click="toggleMute">
						<template #icon>
							<VolumeOffRound v-if="muted || volume === 0" />
							<VolumeDownRound v-else-if="volume < 0.5" />
							<VolumeUpRound v-else />
						</template>
					</NButton>
					<div v-if="!disabled" class="volume-popover-wrap">
						<div class="volume-popover">
							<div class="volume-slider">
								<div class="volume-track" aria-hidden="true">
									<span class="volume-fill" :style="{ width: `${volumePercent}%` }"></span>
								</div>
								<input class="volume-input" type="range" aria-label="音量" :aria-valuetext="`${volumePercent}%`" min="0" max="1" step="0.01" :value="muted ? 0 : volume" @input="changeVolume(readSlider($event))" />
							</div>
							<span class="volume-percent">{{ volumePercent }}%</span>
						</div>
					</div>
				</div>
				<NButton quaternary circle size="small" :disabled :aria-label="fullscreen ? '退出全屏' : '全屏'" :title="fullscreen ? '退出全屏' : '全屏'" @click="toggleFullscreen">
					<template #icon>
						<FullscreenExitRound v-if="fullscreen" />
						<FullscreenRound v-else />
					</template>
				</NButton>
			</div>
		</div>
	</div>
</template>

<style scoped>
	.review-player {
		container: playback / inline-size;
		border: 1px solid var(--player-line);
		border-radius: 8px;
		background: var(--player-panel);
		outline: none;
	}

	.review-player:focus-visible {
		outline: 2px solid var(--player-accent);
		outline-offset: 2px;
	}

	.review-surface {
		border-radius: 7px 7px 0 0;
	}

	.review-controls,
	.transport-actions,
	.quality-option,
	.pitch-option,
	.volume-popover {
		display: flex;
		align-items: center;
	}

	.review-controls {
		gap: 8px;
		min-height: 44px;
		padding: 6px 10px;
		border-top: 1px solid var(--player-line);
		border-radius: 0 0 7px 7px;
		background: var(--player-panel);
		color: var(--player-text);
	}

	.transport-actions {
		gap: 4px;
		flex-shrink: 0;
	}

	.timeline {
		position: relative;
		flex: 1 1 40px;
		min-width: 0;
	}

	.seek-tooltip {
		position: absolute;
		bottom: calc(100% + 6px);
		z-index: 2;
		padding: 2px 6px;
		border-radius: 4px;
		background: rgb(0 0 0 / 82%);
		color: #fff;
		font-size: 11px;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		line-height: 1.4;
		white-space: nowrap;
		transform: translateX(-50%);
		pointer-events: none;
		box-shadow: 0 2px 6px rgb(0 0 0 / 25%);
	}

	.seek-track {
		position: absolute;
		inset: 50% 6px auto;
		height: 4px;
		overflow: hidden;
		transform: translateY(-50%);
		border-radius: 999px;
		background: color-mix(in srgb, var(--player-text) 16%, transparent);
		pointer-events: none;
		transition: height 0.15s ease;
	}

	.timeline:is(:hover, :focus-within) .seek-track {
		height: 6px;
	}

	.seek-track span {
		position: absolute;
		inset-block: 0;
	}

	.buffered {
		background: color-mix(in srgb, var(--player-accent) 32%, transparent);
	}

	.played {
		left: 0;
		background: var(--player-accent);
	}

	.seek-input {
		position: relative;
		display: block;
		width: 100%;
		height: 22px;
		margin: 0;
		appearance: none;
		background: transparent;
		cursor: pointer;
	}

	.seek-input:disabled {
		cursor: not-allowed;
	}

	.seek-input::-webkit-slider-thumb {
		width: 12px;
		height: 12px;
		appearance: none;
		border: 2px solid var(--player-panel);
		border-radius: 50%;
		background: var(--player-accent);
		box-shadow: 0 1px 3px rgb(0 0 0 / 28%);
		transition: transform 0.15s ease, box-shadow 0.15s ease;
	}

	.seek-input:not(:disabled):is(:hover, :active, :focus-visible)::-webkit-slider-thumb {
		transform: scale(1.15);
		box-shadow: 0 0 0 4px color-mix(in srgb, var(--player-accent) 22%, transparent);
	}

	.seek-input::-moz-range-thumb {
		box-sizing: border-box;
		width: 12px;
		height: 12px;
		border: 2px solid var(--player-panel);
		border-radius: 50%;
		background: var(--player-accent);
		box-shadow: 0 1px 3px rgb(0 0 0 / 28%);
		transition: transform 0.15s ease, box-shadow 0.15s ease;
	}

	.seek-input:not(:disabled):is(:hover, :active, :focus-visible)::-moz-range-thumb {
		transform: scale(1.15);
		box-shadow: 0 0 0 4px color-mix(in srgb, var(--player-accent) 22%, transparent);
	}

	.time-label {
		height: 28px;
		padding: 0 8px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.time-current {
		color: var(--player-text-strong);
	}

	.time-divider {
		margin: 0 3px;
		color: var(--player-text-muted);
		opacity: 0.7;
	}

	.time-duration {
		color: var(--player-text-muted);
	}

	.quality-trigger,
	.speed-trigger {
		height: 28px;
		padding: 0 8px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.quality-options {
		display: grid;
		gap: 2px;
		min-width: 172px;
	}

	.quality-options :deep(.n-button__content) {
		width: 100%;
	}

	.quality-option,
	.pitch-option {
		justify-content: space-between;
		gap: 12px;
	}

	.quality-option > :last-child {
		color: var(--player-text-muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.rate-options {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 4px;
	}

	.pitch-option {
		margin-top: 8px;
		padding: 8px 6px 2px;
		border-top: 1px solid var(--player-line);
		font-size: 12px;
	}

	.volume {
		position: relative;
	}

	.volume-popover-wrap {
		position: absolute;
		right: 0;
		bottom: 100%;
		z-index: 3;
		padding-bottom: 8px;
		opacity: 0;
		visibility: hidden;
		transform: translateY(4px);
		transition: opacity 0.15s ease, transform 0.15s ease, visibility 0.15s ease;
	}

	.volume:is(:hover, :focus-within) .volume-popover-wrap {
		opacity: 1;
		visibility: visible;
		transform: translateY(0);
	}

	.volume-popover {
		gap: 8px;
		width: 156px;
		padding: 8px 10px;
		border: 1px solid var(--player-line);
		border-radius: 8px;
		background: var(--player-popover);
		box-shadow: var(--player-shadow);
		color: var(--player-text);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.volume-slider {
		position: relative;
		flex: 1;
		min-width: 0;
	}

	.volume-track {
		position: absolute;
		inset: 50% 0 auto;
		height: 4px;
		overflow: hidden;
		transform: translateY(-50%);
		border-radius: 999px;
		background: color-mix(in srgb, var(--player-text) 16%, transparent);
		pointer-events: none;
	}

	.volume-fill {
		position: absolute;
		inset-block: 0;
		left: 0;
		background: var(--player-accent);
	}

	.volume-input {
		position: relative;
		display: block;
		width: 100%;
		height: 18px;
		margin: 0;
		appearance: none;
		background: transparent;
		cursor: pointer;
	}

	.volume-input::-webkit-slider-thumb {
		width: 11px;
		height: 11px;
		appearance: none;
		border: 2px solid var(--player-popover);
		border-radius: 50%;
		background: var(--player-accent);
		box-shadow: 0 1px 3px rgb(0 0 0 / 28%);
	}

	.volume-input::-moz-range-thumb {
		box-sizing: border-box;
		width: 11px;
		height: 11px;
		border: 2px solid var(--player-popover);
		border-radius: 50%;
		background: var(--player-accent);
		box-shadow: 0 1px 3px rgb(0 0 0 / 28%);
	}

	.volume-percent {
		min-width: 34px;
		color: var(--player-text-muted);
		text-align: right;
	}

	@container playback (max-width: 520px) {
		.review-controls {
			flex-wrap: wrap;
			row-gap: 4px;
		}

		.timeline {
			order: -1;
			flex-basis: 100%;
		}

		.transport-actions {
			flex: 1;
		}

		.time-label {
			margin-right: auto;
		}
	}

	.review-player:fullscreen {
		display: flex;
		flex-direction: column;
		border: 0;
		border-radius: 0;
		background: #000;
	}

	.review-player:fullscreen .review-surface {
		flex: 1;
		min-height: 0;
		aspect-ratio: auto;
		border-radius: 0;
	}

	.review-player:fullscreen .review-controls {
		padding: 8px 16px;
		border-radius: 0;
	}
</style>
