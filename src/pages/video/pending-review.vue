<script setup lang="ts">
	import { computed, onMounted, ref, shallowRef } from "vue";
	import { useRouter } from "vue-router";
	import { useMessage } from "naive-ui";
	import { createVideoReviewWriter, getReviewPool, reviewErrorMessage } from "api/Video/VideoReviewController";
	import type { VideoReviewPool } from "api/Video/VideoReviewDto";
	import { formatReviewCountdown, useVideoReviewClock } from "composables/video-review-clock";
	import { formatReviewDate, reviewRoute } from "utils/video-review";

	const router = useRouter();
	const message = useMessage();
	const write = createVideoReviewWriter();
	const { serverNow, updateTime } = useVideoReviewClock();
	const pool = shallowRef<VideoReviewPool>();
	const loading = ref(false);
	const writing = ref(false);
	const error = ref("");
	const claim = computed(() => pool.value?.claim);
	const timeRemaining = computed(() => (claim.value?.expiresAt ?? 0) - serverNow.value);
	const active = computed(() => !!claim.value && timeRemaining.value > 0);
	const statistics = computed(() => [
		{ label: "可领取", value: pool.value?.available },
		{ label: "高亮中", value: pool.value?.highlighted },
		{ label: "等待转码", value: pool.value?.waiting },
		{ label: "转码失败", value: pool.value?.failed },
	]);

	async function load() {
		if (loading.value) return;
		loading.value = true;
		error.value = "";
		try {
			const result = await getReviewPool();
			pool.value = result;
			updateTime(result.serverTime);
		} catch (cause) {
			error.value = reviewErrorMessage(cause);
		} finally {
			loading.value = false;
		}
	}

	async function draw() {
		if (writing.value) return;
		writing.value = true;
		error.value = "";
		try {
			const result = await write("review/pool/claim", {});
			await router.push(reviewRoute(result.claim.videoId, "pool"));
		} catch (cause) {
			error.value = reviewErrorMessage(cause);
		} finally {
			writing.value = false;
		}
	}

	async function release() {
		if (!claim.value || !active.value || writing.value) return;
		writing.value = true;
		try {
			await write("review/pool/release", { claimId: claim.value.claimId });
			message.success("已释放当前任务");
			await load();
		} catch (cause) {
			await load();
			error.value = reviewErrorMessage(cause);
		} finally {
			writing.value = false;
		}
	}

	onMounted(() => void load());
</script>

<template>
	<div class="container max-sm:px-5">
		<PageHeading>视频审核工作台</PageHeading>
		<NAlert v-if="error" type="error" class="mb-4">{{ error }}</NAlert>
		<div class="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
			<NCard v-for="stat in statistics" :key="stat.label" size="small">
				<NStatistic :label="stat.label" :value="stat.value ?? '—'" />
			</NCard>
		</div>
		<NCard :title="active ? '当前任务' : '随机领取'">
			<NSpin :show="loading">
				<template v-if="claim && active">
					<NSpace align="center" :wrapItem="false">
						<strong>KVID {{ claim.videoId }}</strong>
						<NTag :type="timeRemaining < 120000 ? 'warning' : 'info'">剩余 {{ formatReviewCountdown(timeRemaining) }}</NTag>
						<NText depth="3">过期时间 {{ formatReviewDate(claim.expiresAt) }}</NText>
					</NSpace>
					<NSpace class="mt-4" :wrapItem="false">
						<RouterLink :to="reviewRoute(claim.videoId, 'pool')"><NButton type="primary">继续审核</NButton></RouterLink>
						<NPopconfirm positiveText="释放" negativeText="取消" @positiveClick="release">
							<template #trigger><NButton :loading="writing">释放任务</NButton></template>
							释放后，本次领取将结束。
						</NPopconfirm>
					</NSpace>
				</template>
				<NSpace v-else :wrapItem="false">
					<NButton type="primary" :loading="writing" :disabled="!pool || loading" @click="draw">随机领取</NButton>
					<NButton :disabled="writing" @click="load">刷新统计</NButton>
					<RouterLink to="/video/highlight"><NButton quaternary>查看高亮讨论</NButton></RouterLink>
				</NSpace>
			</NSpin>
		</NCard>
	</div>
</template>
