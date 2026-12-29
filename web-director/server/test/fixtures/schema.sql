-- Director 桌面版 dm_* 表结构快照（仅 DDL，不含任何用户数据）。
-- 供 API 集成测试初始化临时 studio.sqlite；来源：本机工作区 studio.sqlite 的 sqlite_master。
CREATE TABLE dm_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      logline TEXT NOT NULL DEFAULT '',
      aspect TEXT NOT NULL DEFAULT '9:16',
      width INTEGER NOT NULL DEFAULT 480,
      height INTEGER NOT NULL DEFAULT 864,
      fps INTEGER NOT NULL DEFAULT 24,
      style_lock TEXT NOT NULL DEFAULT '',
      dialogue_lang TEXT NOT NULL DEFAULT 'zh',
      episode_duration_sec INTEGER NOT NULL DEFAULT 60,
      default_shot_mode TEXT NOT NULL DEFAULT 'r2v',
      cover TEXT NOT NULL DEFAULT '',
      episode_mode TEXT NOT NULL DEFAULT 'single',
      kind TEXT NOT NULL DEFAULT 'short_drama',
      extra TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_episodes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      logline TEXT NOT NULL DEFAULT '',
      synopsis TEXT NOT NULL DEFAULT '',
      script_confirmed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, script_source TEXT NOT NULL DEFAULT '',
      UNIQUE(project_id, number)
    );
CREATE TABLE dm_scenes (
      id TEXT PRIMARY KEY,
      episode_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      heading TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT '',
      dialogue TEXT NOT NULL DEFAULT '',
      emotion TEXT NOT NULL DEFAULT '',
      dialogues TEXT NOT NULL DEFAULT '[]',
      duration_sec REAL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_shots (
      id TEXT PRIMARY KEY,
      episode_id TEXT NOT NULL,
      scene_id TEXT NOT NULL DEFAULT '',
      number INTEGER NOT NULL,
      duration_sec REAL NOT NULL DEFAULT 5,
      mode TEXT NOT NULL DEFAULT 'r2v',
      visual TEXT NOT NULL DEFAULT '',
      dialogue TEXT NOT NULL DEFAULT '',
      transition TEXT NOT NULL DEFAULT '',
      prompt TEXT NOT NULL DEFAULT '',
      negative_prompt TEXT NOT NULL DEFAULT '',
      prompt_status TEXT NOT NULL DEFAULT 'empty',
      selected INTEGER NOT NULL DEFAULT 1,
      character_ids TEXT NOT NULL DEFAULT '[]',
      scene_asset_id TEXT NOT NULL DEFAULT '',
      prop_ids TEXT NOT NULL DEFAULT '[]',
      start_image TEXT NOT NULL DEFAULT '',
      end_image TEXT NOT NULL DEFAULT '',
      extra TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image_prompt TEXT NOT NULL DEFAULT '',
      image_path TEXT NOT NULL DEFAULT '',
      locked INTEGER NOT NULL DEFAULT 0,
      slot INTEGER,
      extra TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    , image_rev INTEGER NOT NULL DEFAULT 0);
CREATE TABLE dm_agent_sessions (
      id TEXT PRIMARY KEY,
      task_type TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL DEFAULT '',
      episode_id TEXT NOT NULL DEFAULT '',
      skill_key TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_agent_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      skill TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    , summary TEXT NOT NULL DEFAULT '');
CREATE TABLE dm_agent_proposals (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL,
      episode_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      title TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      skill_key TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_installed_skills (
      skill_key TEXT PRIMARY KEY,
      package_key TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      task_type TEXT NOT NULL DEFAULT '',
      run_action TEXT NOT NULL DEFAULT '',
      run_mode TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '',
      plaza_id INTEGER,
      source TEXT NOT NULL DEFAULT 'plaza',
      installed_at INTEGER NOT NULL
    , extra TEXT NOT NULL DEFAULT '{}');
CREATE TABLE dm_swap_sources (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      file_path TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      duration_sec REAL NOT NULL DEFAULT 0,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      fps REAL NOT NULL DEFAULT 24,
      status TEXT NOT NULL DEFAULT 'uploaded',
      active INTEGER NOT NULL DEFAULT 1,
      error TEXT NOT NULL DEFAULT '',
      brief TEXT NOT NULL DEFAULT '',
      scene_apply TEXT NOT NULL DEFAULT '',
      baseline INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_swap_clips (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      origin TEXT NOT NULL DEFAULT 'detect',
      in_sec REAL NOT NULL DEFAULT 0,
      out_sec REAL NOT NULL DEFAULT 0,
      media_path TEXT NOT NULL DEFAULT '',
      poster_path TEXT NOT NULL DEFAULT '',
      duration_sec REAL NOT NULL DEFAULT 0,
      continues INTEGER NOT NULL DEFAULT 0,
      sound TEXT NOT NULL DEFAULT 'source',
      passthrough INTEGER NOT NULL DEFAULT 0,
      scene_id TEXT NOT NULL DEFAULT '',
      scene_pics TEXT NOT NULL DEFAULT '',
      brief TEXT NOT NULL DEFAULT '',
      use_global INTEGER NOT NULL DEFAULT 1,
      result_path TEXT NOT NULL DEFAULT '',
      media_rev INTEGER NOT NULL DEFAULT 1,
      binding_rev INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_swap_frames (
      id TEXT PRIMARY KEY,
      clip_id TEXT NOT NULL,
      role TEXT NOT NULL,
      time_sec REAL NOT NULL DEFAULT 0,
      image_path TEXT NOT NULL DEFAULT ''
    );
CREATE TABLE dm_swap_persons (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      appearance TEXT NOT NULL DEFAULT '',
      sample_path TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'suggested',
      kind TEXT NOT NULL DEFAULT 'person',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_swap_appearances (
      id TEXT PRIMARY KEY,
      person_id TEXT NOT NULL,
      clip_id TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0,
      still_path TEXT NOT NULL DEFAULT ''
    );
CREATE TABLE dm_swap_cast (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0,
      brief TEXT NOT NULL DEFAULT '',
      image_prompt TEXT NOT NULL DEFAULT '',
      prompt_mode TEXT NOT NULL DEFAULT 'text',
      image_history TEXT NOT NULL DEFAULT '[]',
      image_meta TEXT NOT NULL DEFAULT '',
      locked INTEGER NOT NULL DEFAULT 0,
      voice_path TEXT NOT NULL DEFAULT '',
      voice_notes TEXT NOT NULL DEFAULT '',
      voice_from TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_swap_cast_images (
      id TEXT PRIMARY KEY,
      cast_id TEXT NOT NULL,
      role TEXT NOT NULL,
      image_path TEXT NOT NULL DEFAULT '',
      scene_background INTEGER NOT NULL DEFAULT 0
    );
CREATE TABLE dm_swap_bindings (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      cast_id TEXT NOT NULL,
      clip_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'suggested',
      prop_asset_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_swap_prompts (
      id TEXT PRIMARY KEY,
      clip_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      current INTEGER NOT NULL DEFAULT 1,
      origin TEXT NOT NULL DEFAULT 'generated',
      media_rev INTEGER NOT NULL DEFAULT 1,
      binding_rev INTEGER NOT NULL DEFAULT 1,
      subject_definitions TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      retention_analysis TEXT NOT NULL DEFAULT '',
      detailed_description TEXT NOT NULL DEFAULT '',
      overall_soundscape TEXT NOT NULL DEFAULT '',
      non_diegetic_music TEXT NOT NULL DEFAULT '',
      body TEXT,
      model TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
CREATE TABLE dm_swap_packs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      file_path TEXT NOT NULL DEFAULT '',
      clip_ids TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
CREATE TABLE dm_asset_attrs (
      asset_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );
CREATE TABLE dm_asset_image_history (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
CREATE TABLE dm_asset_profile_history (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
CREATE TABLE dm_project_topic (
        project_id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
CREATE TABLE dm_project_outline (
        project_id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
CREATE TABLE dm_project_outline_episodes (
        project_id TEXT NOT NULL,
        episode_number INTEGER NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        synopsis TEXT NOT NULL DEFAULT '',
        logline TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, episode_number)
      );
CREATE TABLE dm_project_meta (
        project_id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
CREATE TABLE dm_project_cover_history (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
CREATE TABLE dm_shot_setup (
        shot_id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      );
CREATE TABLE dm_shot_prompt (
        shot_id TEXT PRIMARY KEY,
        prompt TEXT NOT NULL DEFAULT '',
        negative_prompt TEXT NOT NULL DEFAULT '',
        h3 TEXT NOT NULL DEFAULT '',
        frame_prompt TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
CREATE TABLE dm_shot_prompt_history (
        id TEXT PRIMARY KEY,
        shot_id TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
CREATE TABLE dm_shot_setup_history (
        id TEXT PRIMARY KEY,
        shot_id TEXT NOT NULL,
        payload TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
CREATE TABLE dm_agent_message_bodies (
        message_id TEXT PRIMARY KEY,
        text TEXT NOT NULL DEFAULT '',
        meta TEXT NOT NULL DEFAULT '{}'
      );
CREATE TABLE dm_agent_proposal_payloads (
        proposal_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL DEFAULT '{}'
      );
CREATE TABLE dm_tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL DEFAULT '',
      episode_id TEXT NOT NULL DEFAULT '',
      asset_id TEXT NOT NULL DEFAULT '',
      shot_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT '',
      action_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      detail TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      snapshot_name TEXT NOT NULL DEFAULT '',
      abort_key TEXT NOT NULL DEFAULT '',
      abort_channel TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      params_json TEXT NOT NULL DEFAULT '{}',
      hidden_running INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      finished_at INTEGER NOT NULL DEFAULT 0
    );
CREATE TABLE dm_video_calls (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL DEFAULT '',
      episode_id TEXT NOT NULL DEFAULT '',
      shot_id TEXT NOT NULL DEFAULT '',
      shot_number INTEGER NOT NULL DEFAULT 0,
      job_id TEXT NOT NULL DEFAULT '',
      provider_id TEXT NOT NULL DEFAULT '',
      provider_kind TEXT NOT NULL DEFAULT '',
      provider_name TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT '',
      resolution TEXT NOT NULL DEFAULT '',
      seconds INTEGER NOT NULL DEFAULT 0,
      ratio TEXT NOT NULL DEFAULT '',
      remote_id TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'preparing',
      error TEXT NOT NULL DEFAULT '',
      file_refs TEXT NOT NULL DEFAULT '[]',
      request_json TEXT NOT NULL DEFAULT '{}',
      usage_json TEXT NOT NULL DEFAULT '{}',
      video_path TEXT NOT NULL DEFAULT '',
      video_url TEXT NOT NULL DEFAULT '',
      dest_path TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      submitted_at INTEGER NOT NULL DEFAULT 0,
      finished_at INTEGER NOT NULL DEFAULT 0
    );
CREATE INDEX idx_dm_episodes_project ON dm_episodes(project_id, number);
CREATE INDEX idx_dm_scenes_episode ON dm_scenes(episode_id, number);
CREATE INDEX idx_dm_shots_episode ON dm_shots(episode_id, number);
CREATE INDEX idx_dm_assets_project ON dm_assets(project_id, type);
CREATE INDEX idx_dm_agent_sessions_task ON dm_agent_sessions(task_type, updated_at DESC);
CREATE INDEX idx_dm_agent_sessions_project ON dm_agent_sessions(project_id, task_type, updated_at DESC);
CREATE INDEX idx_dm_agent_messages_session ON dm_agent_messages(session_id, created_at);
CREATE INDEX idx_dm_agent_proposals_session ON dm_agent_proposals(session_id, created_at DESC);
CREATE INDEX idx_dm_swap_sources_project ON dm_swap_sources(project_id, active);
CREATE INDEX idx_dm_swap_clips_project ON dm_swap_clips(project_id, number);
CREATE INDEX idx_dm_swap_frames_clip ON dm_swap_frames(clip_id);
CREATE INDEX idx_dm_swap_persons_source ON dm_swap_persons(source_id);
CREATE INDEX idx_dm_swap_appearances_clip ON dm_swap_appearances(clip_id);
CREATE INDEX idx_dm_swap_cast_project ON dm_swap_cast(project_id, sort);
CREATE INDEX idx_dm_swap_prompts_clip ON dm_swap_prompts(clip_id, current);
CREATE INDEX idx_dm_assets_updated ON dm_assets(updated_at DESC);
CREATE INDEX idx_dm_assets_type_updated ON dm_assets(type, updated_at DESC);
CREATE INDEX idx_dm_asset_image_history_asset ON dm_asset_image_history(asset_id, created_at DESC);
CREATE INDEX idx_dm_asset_profile_history_asset ON dm_asset_profile_history(asset_id, created_at DESC);
CREATE INDEX idx_dm_project_cover_history
        ON dm_project_cover_history(project_id, created_at DESC);
CREATE INDEX idx_dm_shot_prompt_history
        ON dm_shot_prompt_history(shot_id, created_at DESC);
CREATE INDEX idx_dm_shot_setup_history
        ON dm_shot_setup_history(shot_id, created_at DESC);
CREATE INDEX idx_dm_tasks_status ON dm_tasks(status, created_at DESC);
CREATE INDEX idx_dm_video_calls_created ON dm_video_calls(created_at DESC);
CREATE INDEX idx_dm_video_calls_remote ON dm_video_calls(provider_kind, remote_id);
CREATE INDEX idx_dm_video_calls_shot ON dm_video_calls(shot_id, created_at DESC);
