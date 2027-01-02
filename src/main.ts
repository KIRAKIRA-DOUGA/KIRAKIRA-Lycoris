import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import { routes } from "vue-router/auto-routes";
import { createPinia } from "pinia";
import { getReviewPool, getVideoReviewDetail, listHighlightedVideos, listReviewVideos, VideoReviewError } from "api/Video/VideoReviewController";
import App from "./App.vue";
import "styles/global.css";

const router = createRouter({ history: createWebHistory(), routes });
router.beforeEach(async to => {
	if (noBackend) return true;
	if (to.path.startsWith("/video/")) {
		try {
			if (to.name === "/video/pending-review") await getReviewPool();
			else if (to.name === "/video/highlight") await listHighlightedVideos(1, 1);
			else if (to.name === "/video/manage") await listReviewVideos({ page: 1, pageSize: 1 });
			else if (to.name === "/video/review/[kvid]") {
				const videoId = Number(to.params.kvid);
				if (Number.isSafeInteger(videoId) && videoId > 0) await getVideoReviewDetail(videoId);
			}
		} catch (error) {
			if (error instanceof VideoReviewError && (error.status === 401 || error.status === 403)) return "/";
		}
		return true;
	}
	if (to.path === "/user/manage") return await getUserInfoAndCheckRole(["administrator"]);
	if (to.path === "/user/block") return await getUserInfoAndCheckRole(["administrator"]);
	if (to.path === "/user/recent") return await getUserInfoAndCheckRole(["administrator"]);
	if (to.path === "/stg-secret") return await getUserInfoAndCheckRole(["developer"]);
	if (to.path === "/rbac/api-path") return await getUserInfoAndCheckRole(["root", "developer"]);
	if (to.path === "/rbac/role") return await getUserInfoAndCheckRole(["root"]);
	if (to.path === "/rbac/user-roles") return await getUserInfoAndCheckRole(["root"]);
	console.log("to", to.path);
	return true;
});
router.afterEach(async () => {
	await delay(100);
	const activeLink = document.querySelector<HTMLElement>(".n-menu-item-content--selected");
	if (activeLink?.scrollIntoViewIfNeeded) activeLink?.scrollIntoViewIfNeeded();
	else activeLink?.scrollIntoView();
});

const pinia = createPinia();
const app = createApp(App);
app.use(pinia);
app.use(router);
app.mount("#app");
