<script setup lang="ts">
	import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
	import { useRoute, useRouter } from "vue-router";
	import { useMessage } from "naive-ui";
	import { createVideoReviewWriter, getVideoReviewDetail, reviewContextChanged, reviewErrorMessage, VideoReviewError } from "api/Video/VideoReviewController";
	import type { AssetSlot, VideoReviewContext, VideoReviewDecision, VideoReviewDetail, VideoReviewPart } from "api/Video/VideoReviewDto";
	import { formatReviewCountdown, useVideoReviewClock } from "composables/video-review-clock";
	import { describeReviewReason, reviewRoute, videoReviewStatusLabels } from "utils/video-review";
	import VideoReviewActions from "components/VideoReviewActions.vue";
	import VideoReviewDecisionPanel from "components/VideoReviewDecisionPanel.vue";
	import VideoReviewHistory from "components/VideoReviewHistory.vue";
	import VideoReviewMetadata from "components/VideoReviewMetadata.vue";
	import VideoReviewPlayer from "components/VideoReviewPlayer.vue";
	import VideoReviewStatus from "components/VideoReviewStatus.vue";

	const message = useMessage();
	const route = useRoute("/video/review/[kvid]");
	const router = useRouter();
	const write = createVideoReviewWriter();
	const self = useSelfUserInfoStore();
	const { serverNow, updateTime } = useVideoReviewClock();
	const videoId = computed(() => Number(route.params.kvid));
	const source = computed(() => route.query.from === "pool" ? "pool" : route.query.from === "highlight" ? "highlight" : "manage");
	const returnRoute = computed(() => ({
		manage: { path: "/video/manage", label: "视频管理" },
		pool: { path: "/video/pending-review", label: "审核工作台" },
		highlight: { path: "/video/highlight", label: "高亮讨论池" },
	})[source.value]);

	const detail = shallowRef<VideoReviewDetail>();
	const loading = ref(false);
	const busy = ref(false);
	const heartbeatBusy = ref(false);
	const completedVersion = ref<number>();
	const complete = computed(() => completedVersion.value !== undefined && completedVersion.value === detail.value?.video.reviewVersion);
	const error = ref("");
	const stale = ref("");
	const renewalNotice = ref("");
	const playerPart = ref<string>();
	const slot = ref<AssetSlot>("current");
	const versionKey = ref(0);
	const remaining = computed(() => (detail.value?.claim?.expiresAt ?? 0) - serverNow.value);
	const maxRemaining = computed(() => (detail.value?.claim?.maxExpiresAt ?? 0) - serverNow.value);
	const leaseExpired = computed(() => !!detail.value?.claim && remaining.value <= 0);
	const ownVideo = computed(() => !!detail.value && (
		detail.value.isOwnVideo || detail.value.permissions.ownVideo || self.uid !== undefined && self.uid === detail.value.video.uploaderId
	));
	const pickedPart = computed(() => detail.value?.video.videoPart.find(part => part.partId === playerPart.value));
	const foundTask = computed(() => {
		const targets = detail.value?.targets;
		return !!targets && (!!targets.targetPartIds.length || targets.metadata || !!targets.partSourceIds.length || !!targets.partTitleIds?.length || detail.value?.video.reviewStatus === "pending");
	});
	const requiredContextMissing = computed(() => source.value === "pool" && !detail.value?.claim || source.value === "highlight" && !detail.value?.video.isHighlighted);
	const contextUnavailable = computed(() => !!stale.value || leaseExpired.value || requiredContextMissing.value);
	const canDecide = computed(() => !!detail.value?.permissions.decide && foundTask.value && !ownVideo.value && !contextUnavailable.value && !complete.value);
	const canReviewAssets = computed(() => detail.value?.video.assetState !== "waiting" && detail.value?.video.assetState !== "failed");
	let loadSequence = 0;
	let destroyed = false;
	let heartbeat: number | undefined;

	function invalidate(text: string) {
		stale.value = text;
	}

	function choosePart(part: VideoReviewPart, preferPending = false) {
		playerPart.value = part.partId;
		slot.value = preferPending && part.pendingAssetStatus === "pending" ? "pending" : "current";
	}

	async function load() {
		if (!Number.isSafeInteger(videoId.value) || videoId.value <= 0) {
			error.value = "无效的稿件 KVID。";
			return;
		}
		const seq = ++loadSequence;
		error.value = "";
		loading.value = true;
		try {
			const result = await getVideoReviewDetail(videoId.value);
			if (destroyed || seq !== loadSequence) return;
			if (result.video.reviewVersion !== completedVersion.value) completedVersion.value = undefined;
			detail.value = result;
			stale.value = "";
			renewalNotice.value = "";
			versionKey.value++;
			updateTime(result.serverTime);
			const part = result.video.videoPart.find(item => item.partId === playerPart.value);
			const { targetPartIds, partSourceIds, partTitleIds } = result.targets;
			const fallback = part ?? result.video.videoPart.find(({ partId }) =>
				targetPartIds.includes(partId) || partSourceIds.includes(partId) || partTitleIds?.includes(partId)) ?? result.video.videoPart[0];
			if (fallback) choosePart(fallback, part && slot.value === "pending" || !part && result.targets.partSourceIds.includes(fallback.partId));
			else playerPart.value = undefined;
		} catch (cause) {
			if (seq === loadSequence && !destroyed) error.value = reviewErrorMessage(cause);
		} finally {
			if (seq === loadSequence) loading.value = false;
		}
	}

	function context(current: VideoReviewDetail): VideoReviewContext {
		return {
			videoId: current.video.videoId,
			reviewVersion: current.video.reviewVersion,
			claimId: current.claim?.claimId,
			highlightSessionId: current.video.highlightSessionId,
		};
	}

	async function decide(decisions: VideoReviewDecision[]) {
		if (!canDecide.value || !detail.value || busy.value || loading.value) return;
		busy.value = true;
		error.value = "";
		try {
			const result = await write("review/decide", { ...context(detail.value), decisions });
			completedVersion.value = result.reviewVersion;
			message.success("审核决策已提交");
			await load();
		} catch (cause) {
			handleError(cause);
		} finally {
			busy.value = false;
		}
	}

	async function renew() {
		const current = detail.value?.claim;
		if (!current || document.visibilityState !== "visible" || remaining.value <= 0 || maxRemaining.value <= 0 || !!stale.value || loading.value || complete.value || busy.value || heartbeatBusy.value) return;
		heartbeatBusy.value = true;
		try {
			const response = await write("review/pool/renew", { claimId: current.claimId });
			if (destroyed || detail.value?.claim?.claimId !== current.claimId) return;
			detail.value = { ...detail.value, claim: response.claim };
			updateTime(response.serverTime);
			renewalNotice.value = "";
		} catch (cause) {
			if (destroyed || detail.value?.claim?.claimId !== current.claimId) return;
			if (cause instanceof VideoReviewError && ["CLAIM_LIMIT", "RENEW_LIMIT", "RENEW_LIMIT_REACHED"].includes(cause.code))
				renewalNotice.value = reviewErrorMessage(cause);
			else handleError(cause);
		} finally {
			heartbeatBusy.value = false;
		}
	}

	async function release() {
		const claim = detail.value?.claim;
		if (!claim || leaseExpired.value || busy.value) return;
		busy.value = true;
		try {
			await write("review/pool/release", { claimId: claim.claimId });
			message.success("已释放当前任务");
			await router.push("/video/pending-review");
		} catch (cause) {
			handleError(cause);
		} finally {
			busy.value = false;
		}
	}

	async function next() {
		if (busy.value || !complete.value) return;
		busy.value = true;
		error.value = "";
		try {
			const result = await write("review/pool/claim", {});
			if (result.claim.videoId === videoId.value) {
				completedVersion.value = undefined;
				await load();
			} else
				await router.push(reviewRoute(result.claim.videoId, "pool"));
		} catch (cause) {
			error.value = reviewErrorMessage(cause);
		} finally {
			busy.value = false;
		}
	}

	async function changed(action: "lock" | "unlock" | "delete" | "highlight" | "unhighlight") {
		if (action === "delete")
			await router.push("/video/manage");
		else {
			await load();
			if (action === "highlight") await router.replace(reviewRoute(videoId.value, "highlight"));
			if (action === "unhighlight") await router.replace(reviewRoute(videoId.value, "manage"));
		}
	}

	function handleError(cause: unknown) {
		const text = reviewErrorMessage(cause);
		if (reviewContextChanged(cause)) invalidate(text);
		else error.value = text;
	}

	function returnToPage() {
		if (document.visibilityState !== "visible" || remaining.value > 300000) return;
		void renew();
	}

	function formatTiers(tiers: unknown) {
		if (Array.isArray(tiers)) return tiers.map(tier => typeof tier === "object" && tier !== null ? JSON.stringify(tier) : tier).join(" · ");
		if (tiers && typeof tiers === "object") return Object.entries(tiers).map(([tier, state]) => `${tier} ${String(state)}`).join(" · ");
		return "";
	}

	onMounted(() => {
		void load();
		heartbeat = window.setInterval(() => void renew(), 300000);
		document.addEventListener("visibilitychange", returnToPage);
	});
	onBeforeUnmount(() => {
		destroyed = true;
		window.clearInterval(heartbeat);
		document.removeEventListener("visibilitychange", returnToPage);
	});
</script>

<template>
	<div class="container max-sm:px-5">
		<NSpace align="center" justify="space-between" :wrapItem="false">
			<RouterLink :to="returnRoute.path"><NButton text>返回{{ returnRoute.label }}</NButton></RouterLink>
			<NButton :loading="loading" :disabled="busy" @click="load">重新加载</NButton>
		</NSpace>
		<PageHeading>{{ detail?.video.title || '稿件审核' }}</PageHeading>
		<NAlert v-if="error" type="error" class="mb-4">{{ error }}</NAlert>
		<NSpin :show="loading">
			<template v-if="detail">
				<NSpace align="center" :wrapItem="false" class="mb-4">
					<NText depth="3">KVID {{ videoId }} · 审核版本 {{ detail.video.reviewVersion }}</NText>
					<VideoReviewStatus :video="detail.video" />
					<NTag v-if="detail.claim && !leaseExpired" :type="remaining < 120000 ? 'warning' : 'info'">租约剩余 {{ formatReviewCountdown(remaining) }}</NTag>
				</NSpace>
				<NAlert v-if="ownVideo" type="info" class="mb-4">此稿件由当前账号上传，审核和讨论操作需要回避。</NAlert>
				<NAlert v-if="detail.currentClaimHeldByOther" type="info" class="mb-4">其他审核员持有当前任务的租约。</NAlert>
				<NAlert v-if="stale" type="warning" class="mb-4">{{ stale }}</NAlert>
				<NAlert v-if="!stale && (leaseExpired || requiredContextMissing) && !complete" type="warning" class="mb-4">
					{{ source === 'highlight' ? '原讨论轮次已结束，请从高亮讨论池重新进入。' : '当前页面缺少有效租约，请返回审核工作台继续。' }}
				</NAlert>
				<NAlert v-if="!leaseExpired && (renewalNotice || detail.claim && maxRemaining <= 300000)" type="warning" class="mb-4">
					{{ renewalNotice || '领取时间即将达到两小时上限，请尽快提交决策或释放任务。' }}
				</NAlert>
				<NAlert v-if="complete" type="success" class="mb-4">
					<NSpace align="center" :wrapItem="false">
						<span>审核决策已提交。</span>
						<NButton v-if="source === 'pool'" type="primary" size="small" :loading="busy" @click="next">抽取下一条</NButton>
					</NSpace>
				</NAlert>
				<div class="grid items-start gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(22rem,1fr)] xl:grid-rows-[auto_1fr]">
					<NCard class="min-w-0" size="small" title="分 P 预览">
						<VideoReviewPlayer
							v-if="pickedPart && detail.permissions.preview && !stale && !leaseExpired"
							:key="`${pickedPart.partId}:${slot}:${detail.video.reviewVersion}:${versionKey}`"
							:videoId
							:partId="pickedPart.partId"
							:assetSlot="slot"
							:reviewVersion="detail.video.reviewVersion"
							:serverNow
							:tiers="slot === 'pending' ? pickedPart.pendingTiers : pickedPart.tiers"
							:canShowDanmaku="slot === 'current' && detail.video.reviewStatus === 'approved' && pickedPart.reviewStatus === 'approved'"
							@invalidated="invalidate"
						/>
						<NEmpty v-else :description="stale || leaseExpired ? '请刷新后重新播放' : '当前没有可预览的素材'" class="my-5" />
					</NCard>
					<div class="min-w-0 space-y-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
						<NCard size="small" title="分 P 列表" role="region" aria-label="分 P 列表">
							<NSpace v-if="pickedPart?.pendingAssetStatus === 'pending'" :wrapItem="false">
								<NButton size="small" :type="slot === 'current' ? 'primary' : 'default'" @click="slot = 'current'">当前视频源</NButton>
								<NButton size="small" :type="slot === 'pending' ? 'primary' : 'default'" @click="slot = 'pending'">换源修订</NButton>
							</NSpace>
							<NP v-if="pickedPart">
								<NText depth="3">转码档位 {{ formatTiers(slot === 'pending' ? pickedPart.pendingTiers : pickedPart.tiers) || '—' }}</NText>
							</NP>
							<NEmpty v-if="!detail.video.videoPart.length" description="暂无分 P" />
							<NSpace v-else vertical class="max-h-72 overflow-y-auto" :wrapItem="false">
								<div v-for="(part, index) in detail.video.videoPart" :key="part.partId">
									<div class="flex flex-wrap items-center gap-2">
										<NButton
											size="small"
											class="max-w-full [&_.n-button__content]:min-w-0"
											:secondary="playerPart === part.partId"
											:type="playerPart === part.partId ? 'primary' : 'default'"
											:aria-pressed="playerPart === part.partId"
											:title="part.videoPartTitle"
											@click="choosePart(part, detail.targets.partSourceIds.includes(part.partId))"
										>
											<span class="truncate">P{{ index + 1 }} {{ part.videoPartTitle || '未命名分 P' }}</span>
										</NButton>
										<NTag size="small" :type="part.reviewStatus === 'approved' ? 'success' : part.reviewStatus === 'rejected' ? 'error' : 'warning'">{{ videoReviewStatusLabels[part.reviewStatus] }}</NTag>
										<NTag v-if="part.processingState === 'failed' || part.pendingProcessingState === 'failed'" size="small" type="error">转码失败</NTag>
										<NTag v-if="part.pendingAssetStatus" size="small" :type="part.pendingAssetStatus === 'pending' ? 'warning' : 'error'">{{ part.pendingAssetStatus === 'pending' ? '换源待审' : '换源打回' }}</NTag>
									</div>
									<NP v-if="part.pendingTitle !== undefined" class="mb-0">
										<NTag size="small" type="warning">待审标题</NTag> {{ part.pendingTitle }}
									</NP>
									<NP v-if="part.rejectReasonCodes?.length || part.rejectReasonDetail" class="mb-0">
										{{ describeReviewReason({ reasonCodes: part.rejectReasonCodes, reasonDetail: part.rejectReasonDetail, reasonSnapshot: part.rejectReasonSnapshot }) }}
									</NP>
									<NP v-if="part.pendingAssetReason" class="mb-0">{{ describeReviewReason(part.pendingAssetReason) }}</NP>
								</div>
							</NSpace>
						</NCard>
						<VideoReviewMetadata :video="detail.video" />
						<VideoReviewDecisionPanel
							v-if="detail.permissions.decide && foundTask && !ownVideo && !complete"
							:key="`decisions:${versionKey}`"
							:detail
							:disabled="!canDecide || loading || !canReviewAssets"
							:busy
							@submit="decide"
						/>
						<NCard title="稿件操作" size="small">
							<VideoReviewActions :detail :disabled="!!stale || loading || busy" @invalidated="invalidate" @changed="changed" />
							<NPopconfirm v-if="detail.claim && !leaseExpired" positiveText="释放" negativeText="取消" @positiveClick="release">
								<template #trigger>
									<NButton class="mt-3" :disabled="loading || !!stale" :loading="busy">释放任务</NButton>
								</template>
								释放后，本次领取将结束。
							</NPopconfirm>
						</NCard>
					</div>
					<div class="min-w-0 xl:col-start-1 xl:row-start-2">
						<VideoReviewHistory :key="`history:${versionKey}`" :detail :disabled="contextUnavailable || loading" @invalidated="invalidate" />
					</div>
				</div>
			</template>
		</NSpin>
	</div>
</template>
