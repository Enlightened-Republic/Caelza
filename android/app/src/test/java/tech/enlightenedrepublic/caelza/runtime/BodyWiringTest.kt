package tech.enlightenedrepublic.caelza.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import tech.enlightenedrepublic.caelza.body.BodyTools
import java.io.File

/** The Runtime's config names the app's Body: the http server with the token, its bundle, the agent, the phone gate. */
class BodyWiringTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun a_fresh_config_gets_the_body_server_bundle_agent_and_risk_profile_once() {
        val store = RuntimeStore(tmp.root)
        assertTrue(store.ensureBodyWiring("tok3n"))
        val text = File(store.configDir, "config.toml").readText()
        assertTrue(text.startsWith(RuntimeStore.DEFAULT_CONFIG))
        assertTrue(text.contains("[[mcp.servers]]\nname = \"body\"\ntransport = \"http\"\nurl = \"http://127.0.0.1:42618/mcp\"\nheaders = { Authorization = \"Bearer tok3n\" }\ntool_timeout_secs = 120\n"))
        assertTrue(text.contains("[mcp_bundles.body]\nservers = [\"body\"]"))
        assertTrue(text.contains("[agents.main]\nmcp_bundles = [\"body\"]\nrisk_profile = \"phone\""))
        assertTrue(text.contains("[risk_profiles.phone]\nlevel = \"supervised\""))
        val auto = text.substringAfter("auto_approve = [").substringBefore("]")
        val ask = text.substringAfter("always_ask = [").substringBefore("]")
        for (name in BodyTools.names(BodyTools.Safety.READ_ONLY)) assertTrue(name, "\"body__$name\"," in auto)
        for (name in BodyTools.names(BodyTools.Safety.DESTRUCTIVE)) assertTrue(name, "\"body__$name\"," in ask)
        assertTrue("\"body__device_uninstall\"," !in auto && "\"body__device_list\"," !in ask)
        assertFalse("\"body__device_input\"," in auto || "\"body__device_input\"," in ask)
        // The sensors as the Python example gates them: the reads auto-approved, captures and speech on the profile's own policy.
        assertTrue("\"body__sensors_battery\"," in auto && "\"body__sensors_notifications\"," in auto)
        assertFalse("\"body__sensors_camera_photo\"," in auto || "\"body__sensors_camera_photo\"," in ask)
        assertFalse("nothing to add the second time", store.ensureBodyWiring("tok3n"))
        assertEquals(text, File(store.configDir, "config.toml").readText())
        assertEquals(1, Regex("\\[agents\\.main]").findAll(text).count())
    }

    /** The list is explicit: this test pins it, so a new entry is a decision someone made. */
    @Test
    fun the_runtimes_own_reads_are_a_pinned_list_and_nothing_that_changes_things_is_on_it() {
        assertEquals(
            listOf(
                "memory_recall", "file_read", "glob_search", "content_search", "image_info", "calculator", "weather",
                "tool_search", "skills_list", "skill_view", "read_skill", "cron_list", "cron_runs",
                "sessions_current", "sessions_list", "sessions_history",
                "ether_hollow:read", "identity:read", "mcp_resources:list", "mcp_prompts:list",
            ),
            RuntimeStore.READ_ONLY_BUILTINS,
        )
        val auto = RuntimeStore.phoneAutoApprove()
        assertEquals(BodyTools.names(BodyTools.Safety.READ_ONLY).map { "body__$it" } + RuntimeStore.READ_ONLY_BUILTINS, auto)
        assertEquals("no entry twice", auto.size, auto.toSet().size)
        // What changes the phone, spends, posts, sends, deletes or installs is never let through by name.
        val asks = listOf(
            "shell", "file_write", "file_edit", "memory_store", "memory_forget", "memory_purge", "http_request",
            "web_fetch", "web_search_tool", "browser", "browser_open", "ether_hollow", "identity", "look", "voice",
            "skill_manage", "cron_add", "cron_remove", "cron_update", "cron_run", "sessions_send", "sessions_delete",
            "sessions_reset", "mcp_resources", "mcp_prompts", "shape_agent", "git_operations", "file_download", "*",
        )
        for (name in asks) assertFalse(name, name in auto)
        for (safety in listOf(BodyTools.Safety.DESTRUCTIVE, BodyTools.Safety.NEUTRAL)) {
            for (name in BodyTools.names(safety)) assertFalse(name, "body__$name" in auto)
        }
        // A fresh install's profile carries the whole list, and the destructive tools still always ask.
        val block = RuntimeStore.riskProfileBlock()
        val written = block.substringAfter("auto_approve = [").substringBefore("]")
        for (name in auto) assertTrue(name, "\"$name\"," in written)
        assertTrue("\"body__device_uninstall\"," in block.substringAfter("always_ask = ["))
    }

    /** v0.8.15 and earlier wrote only the Body's reads, as they were on the day of the install. */
    @Test
    fun an_install_from_before_gains_the_reads_once_and_the_owners_later_changes_hold() {
        val store = RuntimeStore(tmp.root)
        store.configDir.mkdirs()
        val old = "schema_version = 3\n\n[agents.main]\nmcp_bundles = [\"body\"]\nrisk_profile = \"phone\"\n\n" +
            "[risk_profiles.phone]\nlevel = \"supervised\"\nauto_approve = [\n  \"body__device_list\",\n  \"body__device_health\",\n]\n" +
            "always_ask = [\n  \"body__device_uninstall\",\n]\n\n[risk_profiles.other]\nauto_approve = [\"x\"]\n"
        File(store.configDir, "config.toml").writeText(old)
        assertTrue(store.ensureBodyWiring("abc"))
        val text = File(store.configDir, "config.toml").readText()
        val auto = text.substringAfter("[risk_profiles.phone]").substringAfter("auto_approve = [").substringBefore("]")
        // What was there stays first, in its order; everything it lacked follows.
        assertTrue(auto, auto.startsWith("\n  \"body__device_list\",\n  \"body__device_health\",\n"))
        for (name in RuntimeStore.phoneAutoApprove()) assertTrue(name, "\"$name\"," in auto)
        assertTrue("\"memory_recall\"," in auto && "\"body__sensors_battery\"," in auto && "\"ether_hollow:read\"," in auto)
        // The rest of the file is as it was: the always_ask list, the other profile.
        assertTrue(text, "always_ask = [\n  \"body__device_uninstall\",\n]\n\n[risk_profiles.other]\nauto_approve = [\"x\"]\n" in text)
        assertTrue(File(store.root, RuntimeStore.READS_MARK).isFile)
        assertFalse("nothing to add the second time", store.ensureBodyWiring("abc"))
        // Later the owner takes a tool off the list by hand: it stays off.
        val hers = text.replace("  \"memory_recall\",\n", "")
        assertFalse("\"memory_recall\"" in hers.substringAfter("[risk_profiles.phone]").substringBefore("always_ask"))
        File(store.configDir, "config.toml").writeText(hers)
        assertFalse(store.ensureBodyWiring("abc"))
        assertEquals(hers, File(store.configDir, "config.toml").readText())
    }

    @Test
    fun a_list_the_owner_changed_by_hand_is_left_exactly_as_it_is() {
        fun profile(list: String) = "[risk_profiles.phone]\nlevel = \"supervised\"\nauto_approve = $list\nalways_ask = []\n"
        // A tool of her own on the list, a star, a comment, something that is not a quoted name,
        // a tool this app would never let through, an emptied list: hands off.
        for (list in listOf(
            "[\"body__device_list\", \"my_own_tool\"]",
            "[\"*\"]",
            "[\n  # mine\n  \"body__device_list\",\n]",
            "[\"body__device_list\", 7]",
            "[\"body__device_uninstall\"]",
            "[]",
        )) {
            assertEquals(list, profile(list), RuntimeStore.repairPhoneReads(profile(list)))
        }
        // No list at all, or no phone profile: nothing to do.
        assertEquals("[risk_profiles.phone]\nlevel = \"supervised\"\n", RuntimeStore.repairPhoneReads("[risk_profiles.phone]\nlevel = \"supervised\"\n"))
        assertEquals("[risk_profiles.other]\nauto_approve = []\n", RuntimeStore.repairPhoneReads("[risk_profiles.other]\nauto_approve = []\n"))
        // Another profile's list is never touched, even when the phone's is repaired.
        val two = profile("[\"body__device_list\"]") + "\n[risk_profiles.guide]\nauto_approve = []\n"
        val fixed = RuntimeStore.repairPhoneReads(two)
        assertTrue(fixed.endsWith("\n[risk_profiles.guide]\nauto_approve = []\n"))
        assertTrue("\"memory_recall\"," in fixed.substringBefore("[risk_profiles.guide]"))
    }

    /** The Runtime writes the list on one line when the dashboard saves; the app's switches add their tools to it. */
    @Test
    fun a_list_the_runtime_rewrote_or_the_apps_switches_added_to_is_brought_up_to_date() {
        val saved = "[risk_profiles.phone]\nlevel = \"supervised\"\nauto_approve = [\"body__device_list\", \"ether_hollow\", \"memory_recall\", \"memory_store\", \"look\"]\nalways_ask = [\"body__device_uninstall\"]\n"
        val fixed = RuntimeStore.repairPhoneReads(saved)
        val auto = fixed.substringAfter("auto_approve = [").substringBefore("]")
        // The switches' tools are the owner's yes: kept, in place, once each.
        assertTrue(auto, auto.startsWith("\n  \"body__device_list\",\n  \"ether_hollow\",\n  \"memory_recall\",\n  \"memory_store\",\n  \"look\",\n"))
        assertEquals(1, Regex("\"memory_recall\"").findAll(auto).count())
        for (name in RuntimeStore.phoneAutoApprove()) assertTrue(name, "\"$name\"," in auto)
        assertTrue(fixed, fixed.endsWith("]\nalways_ask = [\"body__device_uninstall\"]\n"))
        // Up to date already: the same text back.
        assertEquals(fixed, RuntimeStore.repairPhoneReads(fixed))
    }

    @Test
    fun a_config_the_dashboard_shaped_keeps_its_agent_and_only_gains_what_it_lacks() {
        val store = RuntimeStore(tmp.root)
        store.configDir.mkdirs()
        val own = "schema_version = 3\n\n[gateway]\nport = 42617\n\n[agents.main]\nchannels = [\"telegram.home\"]\nrisk_profile = \"phone\"\n"
        File(store.configDir, "config.toml").writeText(own)
        assertTrue(store.ensureBodyWiring("abc"))
        val text = File(store.configDir, "config.toml").readText()
        // The agent keeps its own lines and gains the Body it lacked (its profile it had).
        assertTrue(text, text.startsWith("schema_version = 3\n\n[gateway]\nport = 42617\n\n[agents.main]\nmcp_bundles = [\"body\"]\nchannels = [\"telegram.home\"]\nrisk_profile = \"phone\"\n"))
        assertEquals(1, Regex("\\[agents\\.main]").findAll(text).count())
        assertEquals(1, Regex("risk_profile = ").findAll(text.substringBefore("[risk_profiles")).count())
        assertTrue("name = \"body\"" in text && "[mcp_bundles.body]" in text && "[risk_profiles.phone]" in text)
        assertEquals(42617, Gateway.port(store.configDir))
    }

    /** The app's own first run writes `agents.main.model_provider` before the Body is wired (v0.6.0 left `main` with no profile). */
    @Test
    fun an_agent_the_first_run_made_first_gets_its_profile_and_its_body() {
        val store = RuntimeStore(tmp.root)
        store.configDir.mkdirs()
        val own = "schema_version = 3\n\n[gateway]\nport = 42617\n\n[agents.main]\nmodel_provider = \"llamacpp.local\"\n\n" +
            "[agents.cael]\nmodel_provider = \"llamacpp.guide\"\nrisk_profile = \"guide\"\n\n[risk_profiles.guide]\nlevel = \"readonly\"\ndeny_all_tools = true\n"
        File(store.configDir, "config.toml").writeText(own)
        assertTrue(store.ensureBodyWiring("abc"))
        val text = File(store.configDir, "config.toml").readText()
        // On the local door it lands on the small prompt's profiles in the same write (localDoorProfiles).
        assertTrue(text, text.contains("[agents.main]\nrisk_profile = \"phone_chat\"\nruntime_profile = \"phone_chat\"\nmcp_bundles = [\"body\"]\nmodel_provider = \"llamacpp.local\"\n"))
        assertTrue("[risk_profiles.phone_chat]" in text && "[runtime_profiles.phone_chat]" in text)
        assertEquals(1, Regex("\\[agents\\.main]").findAll(text).count())
        assertTrue("[risk_profiles.phone]" in text && "[mcp_bundles.body]" in text && "name = \"body\"" in text)
        // Cael's section and the guide profile are untouched.
        assertTrue(text.contains("[agents.cael]\nmodel_provider = \"llamacpp.guide\"\nrisk_profile = \"guide\"\n"))
        assertEquals(1, Regex("\\[risk_profiles\\.guide]").findAll(text).count())
        assertFalse("nothing to add the second time", store.ensureBodyWiring("abc"))
        assertEquals(text, File(store.configDir, "config.toml").readText())
    }

    /** Cael only explains: the profile v0.7.0 to v0.8.7 wrote (supervised, his shaping tool) loses every tool. */
    @Test
    fun caels_tool_profile_becomes_readonly_with_no_tools_and_nothing_else_changes() {
        val old = "[agents.cael]\nrisk_profile = \"guide\"\n\n[risk_profiles.guide]\nlevel = \"supervised\"\ndeny_all_tools = false\nallowed_tools = [\"shape_agent\"]\nauto_approve = [\"shape_agent\"]\n\n[risk_profiles.phone]\nlevel = \"supervised\"\n"
        val fixed = RuntimeStore.repairGuideProfile(old)
        assertEquals(
            "[agents.cael]\nrisk_profile = \"guide\"\n\n[risk_profiles.guide]\nlevel = \"readonly\"\ndeny_all_tools = true\nallowed_tools = []\nauto_approve = []\n\n[risk_profiles.phone]\nlevel = \"supervised\"\n",
            fixed,
        )
        // The oldest profile (v0.6.1: readonly, deny_all_tools, no lists) gains the two empty lists.
        val oldest = "[risk_profiles.guide]\nlevel = \"readonly\"\ndeny_all_tools = true\n"
        assertEquals(
            "[risk_profiles.guide]\nallowed_tools = []\nauto_approve = []\nlevel = \"readonly\"\ndeny_all_tools = true\n",
            RuntimeStore.repairGuideProfile(oldest),
        )
        assertEquals(fixed, RuntimeStore.repairGuideProfile(fixed))
        assertEquals("no guide", RuntimeStore.repairGuideProfile("no guide"))
        // The wiring runs it: a config with the old profile is rewritten once.
        val store = RuntimeStore(tmp.root)
        store.configDir.mkdirs()
        File(store.configDir, "config.toml").writeText("schema_version = 3\n\n[agents.main]\nmcp_bundles = [\"body\"]\nrisk_profile = \"phone\"\n\n$old")
        assertTrue(store.ensureBodyWiring("abc"))
        val text = File(store.configDir, "config.toml").readText()
        assertTrue(text, "[risk_profiles.guide]\nlevel = \"readonly\"\ndeny_all_tools = true\nallowed_tools = []\nauto_approve = []\n" in text)
        assertFalse(text, "shape_agent" in text)
        assertFalse(store.ensureBodyWiring("abc"))
    }

    @Test
    fun repair_adds_only_what_the_section_lacks_and_leaves_other_sections_alone() {
        val half = "[agents.main]\nrisk_profile = \"phone\"\nmodel_provider = \"x\"\n\n[agents.other]\nmodel_provider = \"y\"\n"
        assertEquals(
            "[agents.main]\nmcp_bundles = [\"body\"]\nrisk_profile = \"phone\"\nmodel_provider = \"x\"\n\n[agents.other]\nmodel_provider = \"y\"\n",
            RuntimeStore.repairMainAgent(half),
        )
        val whole = "[agents.main]\nmcp_bundles = [\"body\"]\nrisk_profile = \"phone\"\n"
        assertEquals(whole, RuntimeStore.repairMainAgent(whole))
        val last = "[gateway]\nport = 1\n\n[agents.main]\nmodel_provider = \"x\""
        assertEquals("[gateway]\nport = 1\n\n[agents.main]\nrisk_profile = \"phone\"\nmcp_bundles = [\"body\"]\nmodel_provider = \"x\"", RuntimeStore.repairMainAgent(last))
        assertEquals("no main", RuntimeStore.repairMainAgent("no main"))
    }

    @Test
    fun the_local_door_has_a_small_prompts_profiles_and_the_key_door_its_way_back() {
        val store = RuntimeStore(tmp.root)
        // The first run calls this before it points the agent at them, Body wired or not.
        assertTrue(store.ensureLocalProfiles())
        assertFalse("nothing to add the second time", store.ensureLocalProfiles())
        var text = File(store.configDir, "config.toml").readText()
        val risk = text.substringAfter("[risk_profiles.phone_chat]\n").substringBefore("\n[")
        assertTrue(risk, risk.startsWith("level = \"supervised\"\nrequire_approval_for_medium_risk = true\nblock_high_risk_commands = true\n"))
        assertTrue(risk, "allowed_tools = [\"memory_recall\", \"memory_store\", \"memory_forget\", \"look\", \"identity\"]" in risk)
        // Every Body tool is left out by name: an allow-list lets MCP tools through, the denylist wins.
        val excluded = text.substringAfter("excluded_tools = [").substringBefore("]")
        for (safety in BodyTools.Safety.values()) {
            for (name in BodyTools.names(safety)) assertTrue(name, "\"body__$name\"," in excluded)
        }
        assertTrue(text.contains("[runtime_profiles.phone_chat]\nmax_history_messages = 12\nmemory_recall_limit = 2\nmax_tool_result_chars = 2000\nmax_context_tokens = 5120\n"))
        assertTrue(text.contains("[runtime_profiles.phone]\n"))
        // The Body's wiring keeps them and adds only what it lacks.
        assertTrue(store.ensureBodyWiring("abc"))
        text = File(store.configDir, "config.toml").readText()
        assertEquals(1, Regex("\\[risk_profiles\\.phone_chat]").findAll(text).count())
        assertEquals(1, Regex("\\[runtime_profiles\\.phone]").findAll(text).count())
        assertTrue("[risk_profiles.phone]\nlevel" in text)
        // A config that already has one of them gets only the others.
        assertEquals(
            RuntimeStore.LOCAL_RUNTIME_BLOCK + RuntimeStore.KEY_RUNTIME_BLOCK,
            RuntimeStore.missingLocalProfiles("[risk_profiles.phone_chat]\nlevel = \"supervised\"\n"),
        )
        assertEquals("", RuntimeStore.missingLocalProfiles(text))
    }

    @Test
    fun a_small_prompts_profile_from_before_gets_the_tool_result_cap_and_the_budget_on_the_next_start() {
        // v0.8.6's section: the history and the recall only, then the next table.
        val old = "[runtime_profiles.phone_chat]\nmax_history_messages = 12\nmemory_recall_limit = 2\n\n[agents.main.precheck]\nenabled = true\n"
        val repaired = RuntimeStore.repairLocalRuntimeProfile(old)
        assertEquals(
            "[runtime_profiles.phone_chat]\nmax_tool_result_chars = 2000\nmax_context_tokens = 5120\nmax_history_messages = 12\nmemory_recall_limit = 2\n\n[agents.main.precheck]\nenabled = true\n",
            repaired,
        )
        assertEquals("once is enough", repaired, RuntimeStore.repairLocalRuntimeProfile(repaired))
        // A value set by hand stays; only the missing line comes.
        val mine = old.replace("memory_recall_limit = 2\n", "memory_recall_limit = 2\nmax_tool_result_chars = 900\n")
        val kept = RuntimeStore.repairLocalRuntimeProfile(mine)
        assertTrue(kept, "max_tool_result_chars = 900" in kept && "max_tool_result_chars = 2000" !in kept && "max_context_tokens = 5120" in kept)
        // Another table's line of the same name does not count for this one.
        val elsewhere = old + "\n[runtime_profiles.phone]\nmax_context_tokens = 1\n"
        assertTrue("max_context_tokens = 5120" in RuntimeStore.repairLocalRuntimeProfile(elsewhere))
        assertEquals("no section, nothing to do", "[agents.main]\n", RuntimeStore.repairLocalRuntimeProfile("[agents.main]\n"))
        // Both writers apply it: the first run's and the Body's at every start.
        val store = RuntimeStore(tmp.root)
        store.ensureConfig()
        File(store.configDir, "config.toml").appendText("\n" + old)
        assertTrue(store.ensureLocalProfiles())
        assertTrue("max_context_tokens = 5120" in File(store.configDir, "config.toml").readText())
        assertEquals(1, Regex("\\[runtime_profiles\\.phone_chat]").findAll(File(store.configDir, "config.toml").readText()).count())
    }

    @Test
    fun a_provider_without_a_window_gets_its_real_one_and_the_key_profile_caps_tool_answers() {
        // v0.8.10's config on a key: no context_window, so the Runtime budgeted 32,000 tokens.
        val old = "[providers.models.anthropic.default]\nmodel = \"claude-sonnet-5-5\"\n\n" +
            "[providers.models.llamacpp.local]\nmodel = \"gemma\"\n\n" +
            "[providers.models.openai.work]\nmodel = \"gpt-6-luna\"\ncontext_window = 64000\n\n" +
            "[runtime_profiles.phone]\nmax_tool_iterations = 0\n"
        val fixed = RuntimeStore.repairProviderWindows(old)
        assertTrue(fixed, "[providers.models.anthropic.default]\ncontext_window = 200000\nmodel = \"claude-sonnet-5-5\"\n" in fixed)
        // The phone's own model and a window set by hand stay as they are.
        assertTrue(fixed, "[providers.models.llamacpp.local]\nmodel = \"gemma\"\n\n" in fixed)
        assertTrue(fixed, "context_window = 64000" in fixed && "context_window = 128000" !in fixed)
        assertEquals("once is enough", fixed, RuntimeStore.repairProviderWindows(fixed))
        // Two providers of known kinds both get one.
        val two = "[providers.models.anthropic.a]\nmodel = \"x\"\n[providers.models.gemini.b]\nmodel = \"y\"\n"
        val both = RuntimeStore.repairProviderWindows(two)
        assertTrue(both, "context_window = 200000" in both && "context_window = 1000000" in both)
        // The key profile from before gets the tool-answer cap; a new one is written with it.
        val capped = RuntimeStore.repairKeyRuntimeProfile(old)
        assertTrue(capped, "[runtime_profiles.phone]\nmax_actions_per_hour = 120\nmax_tool_result_chars = 12000\nmax_tool_iterations = 60\n" in capped)
        assertEquals(capped, RuntimeStore.repairKeyRuntimeProfile(capped))
        assertTrue("max_tool_result_chars = 12000" in RuntimeStore.KEY_RUNTIME_BLOCK)
        // The Body's wiring applies both at every start.
        val store = RuntimeStore(tmp.root)
        store.ensureConfig()
        File(store.configDir, "config.toml").appendText("\n" + old)
        store.ensureBodyWiring("abc")
        val text = File(store.configDir, "config.toml").readText()
        assertTrue(text, "context_window = 200000" in text && "max_tool_result_chars = 12000" in text)
    }

    @Test
    fun a_provider_models_turn_gets_sixty_tool_rounds_also_on_a_phone_from_before() {
        // A fresh config: the real number, never 0 (the Runtime reads 0 as unset and stops at 10).
        assertEquals(
            "\n# A provider's model: 60 tool rounds a turn, tool answers capped.\n[runtime_profiles.phone]\n" +
                "max_tool_iterations = 60\nmax_actions_per_hour = 120\nmax_tool_result_chars = 12000\n",
            RuntimeStore.KEY_RUNTIME_BLOCK,
        )
        val store = RuntimeStore(tmp.root)
        assertTrue(store.ensureBodyWiring("abc"))
        val config = File(store.configDir, "config.toml")
        val fresh = config.readText()
        assertTrue(fresh, "[runtime_profiles.phone]\nmax_tool_iterations = 60\nmax_actions_per_hour = 120\n" in fresh)
        assertFalse(fresh, "max_tool_iterations = 0" in fresh)
        // The phone's own model keeps its profile as it was: no tool-round or action line.
        val local = "[runtime_profiles.phone_chat]\nmax_history_messages = 12\nmemory_recall_limit = 2\nmax_tool_result_chars = 2000\nmax_context_tokens = 5120\n"
        assertTrue(fresh, local in fresh)
        // v0.8.12's section, as this app wrote it: the 0 becomes 60 and the hourly room comes with it.
        val old = "[runtime_profiles.phone_chat]\nmax_tool_iterations = 0\n\n" +
            "[runtime_profiles.phone]\nmax_tool_iterations = 0\nmax_tool_result_chars = 12000\n\n[agents.main]\nruntime_profile = \"phone\"\n"
        val raised = RuntimeStore.repairKeyRuntimeProfile(old)
        assertEquals(
            "[runtime_profiles.phone_chat]\nmax_tool_iterations = 0\n\n" +
                "[runtime_profiles.phone]\nmax_actions_per_hour = 120\nmax_tool_iterations = 60\nmax_tool_result_chars = 12000\n\n[agents.main]\nruntime_profile = \"phone\"\n",
            raised,
        )
        assertEquals("once is enough", raised, RuntimeStore.repairKeyRuntimeProfile(raised))
        // Numbers set by hand stay, the rounds and the hourly room alike.
        val mine = "[runtime_profiles.phone]\nmax_tool_iterations = 25\nmax_actions_per_hour = 40\nmax_tool_result_chars = 12000\n"
        assertEquals(mine, RuntimeStore.repairKeyRuntimeProfile(mine))
        val spaced = "[runtime_profiles.phone]\n  max_tool_iterations=0  \nmax_actions_per_hour = 40\nmax_tool_result_chars = 12000\n"
        assertEquals(spaced.replace("max_tool_iterations=0  ", "max_tool_iterations = 60"), RuntimeStore.repairKeyRuntimeProfile(spaced))
        assertEquals("no section, nothing to do", "[agents.main]\n", RuntimeStore.repairKeyRuntimeProfile("[agents.main]\n"))
        // Both writers apply it, and a second start changes nothing.
        config.writeText(fresh.replace("max_tool_iterations = 60\nmax_actions_per_hour = 120\n", "max_tool_iterations = 0\n"))
        assertTrue(store.ensureBodyWiring("abc"))
        val started = config.readText()
        assertTrue(started, "max_tool_iterations = 60" in started && "max_actions_per_hour = 120" in started && "max_tool_iterations = 0" !in started)
        assertTrue(started, local in started)
        assertFalse("nothing to change the second time", store.ensureBodyWiring("abc"))
        assertFalse(store.ensureLocalProfiles())
        assertEquals(started, config.readText())
        config.writeText(started.replace("max_tool_iterations = 60", "max_tool_iterations = 0"))
        assertTrue(store.ensureLocalProfiles())
        assertTrue("max_tool_iterations = 60" in config.readText())
        config.writeText(started.replace("max_tool_iterations = 60", "max_tool_iterations = 25"))
        assertFalse(store.ensureBodyWiring("abc"))
        assertTrue("max_tool_iterations = 25" in config.readText())
    }

    @Test
    fun a_phone_on_the_local_door_from_before_moves_to_the_small_prompt_on_the_next_start() {
        val old = "[agents.main]\nmcp_bundles = [\"body\"]\nmodel_provider = \"llamacpp.local\"\nrisk_profile = \"phone\"\n\n[risk_profiles.phone]\nlevel = \"supervised\"\n"
        val moved = RuntimeStore.localDoorProfiles(old)
        assertTrue(moved, moved.startsWith("[agents.main]\nmcp_bundles = [\"body\"]\nmodel_provider = \"llamacpp.local\"\nrisk_profile = \"phone_chat\"\nruntime_profile = \"phone_chat\"\n\n[risk_profiles.phone]"))
        assertEquals(moved, RuntimeStore.localDoorProfiles(moved))
        // On a key, or with a runtime profile someone chose, nothing moves.
        val key = old.replace("llamacpp.local", "anthropic.default")
        assertEquals(key, RuntimeStore.localDoorProfiles(key))
        val chosen = old.replace("risk_profile = \"phone\"\n", "risk_profile = \"phone\"\nruntime_profile = \"mine\"\n")
        assertEquals(chosen, RuntimeStore.localDoorProfiles(chosen))
        // Through the Body's wiring the sections it now names come with it.
        val store = RuntimeStore(tmp.root)
        store.ensureConfig()
        File(store.configDir, "config.toml").appendText("\n" + old)
        assertTrue(store.ensureBodyWiring("abc"))
        val text = File(store.configDir, "config.toml").readText()
        assertTrue("runtime_profile = \"phone_chat\"" in text && "[risk_profiles.phone_chat]" in text && "[runtime_profiles.phone_chat]" in text)
    }
}
