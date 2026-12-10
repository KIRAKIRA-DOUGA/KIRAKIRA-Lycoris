import { computed, onBeforeUnmount, onMounted, ref } from "vue";

export function useVideoReviewClock() {
	const now = ref(Date.now());
	const offset = ref(0);
	let timer: number | undefined;
	onMounted(() => {
		timer = window.setInterval(() => now.value = Date.now(), 1000);
	});
	onBeforeUnmount(() => window.clearInterval(timer));
	return {
		serverNow: computed(() => now.value + offset.value),
		updateTime(serverTime: number) {
			if (Number.isFinite(serverTime)) {
				now.value = Date.now();
				offset.value = serverTime - now.value;
			}
		},
	};
}

export function formatReviewCountdown(milliseconds: number) {
	const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
	const hours = Math.floor(seconds / 3600);
	const minutes = `${Math.floor(seconds / 60) % 60}`.padStart(2, "0");
	const remainder = `${seconds % 60}`.padStart(2, "0");
	return hours ? `${hours}:${minutes}:${remainder}` : `${minutes}:${remainder}`;
}
