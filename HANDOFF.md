---
purpose: ai-agent-handoff
read_when:
  - before_resuming_work
  - before_handing_off_work
  - when_context_is_missing
update_when:
  - work_is_paused
  - handoff_summary_changes
  - verification_status_changes
---

# Handoff

This file summarizes the current working state for the next human or AI agent.
Keep it concise. Do not use this as a full work log or a replacement for `TODO.md` and `DECISIONS.md`.

## Current State

- `README.md` とGitHub Issue #4に基づく実装計画を `PLAN.md` に作成した
- 製品境界はCLI、Product Core、API Adapter、Workflow、runtime、bundle。SkillsとMCPは別途設計する
- 公式OpenAPIへ追跡可能なAPI v2忠実層と、複数操作を合成するWorkflow層を分離する
- 最初の利用可能なWorkflowは `page.export-subtree` によるConfluence REST API v2 snapshot export
- 先に `getPageById`、`getPageDirectChildren`、`getPageAttachments`、`getAttachmentById` の忠実操作を実装する
- snapshotはpage ID主体で保存し、階層は `tree.json` に分離する
- Phase 0を完了し、CLI、API operation model、API mapping、snapshot、認証・安全性、miku-soft参照の契約文書を `docs/` に作成した
- snapshot入力・出力・diagnostics用JSON Schemaと、API envelope・1ページsnapshotの最小fixtureを作成した
- Phase 1を完了し、Node.js 22+ / strict TypeScript package、Vitest、esbuild CLI bundle、importable runtimeを作成した
- `src/generated/confluence-v2-operations.ts` は固定OpenAPIから生成され、source schemaと精度保護用のeffective schemaを保持する
- `operations list/describe` はreview済みの planned / implemented / excluded catalogをcredentialなし・networkなしで公開する。Phase 1では全entryをplannedとして安全に拒否し、実装済みentryだけを後続Phaseでexecutableへ移す
- Phase 2を完了し、HTTPS origin検証、環境permission解析、Basic authorization生成、OpenAPI metadataに基づくpath/query検証・組立、injected fetch、manual redirect、timeout、safe header allowlist、lossless JSON、HTTP/network error正規化を実装した
- executorはenvironment permissionを再検査する。テナント（接続先Confluenceサイト）へ接続する通常テストは存在しない
- Phase 3を完了し、初期4 API operationをimplementedへ移した。CLI `call` はstdin/file JSON、`--allow`、`--dry-run`、safe `--verbose` を扱い、実行時はglobal fetchを明示注入する
- API faithful operationは常に1 HTTP requestだけを行う。`pagination.ts` のbounded iteratorはWorkflow専用で、same-origin・同collection path・cycle・上限を検査する
- Phase 4を完了し、`page.export-subtree` をimplementedへ移した。Workflowは公開API operation portを介してpage取得とdirect-childrenを呼び、BFS、page ID主体のtree、non-page child診断、重複/cycle/limitによるpartial snapshot、stagingからのfinalizeを実装した
- Phase 5を完了し、`includeAttachments: true` でpage attachment metadataをcursor走査する。API metadata取得、same-origin initial link検証、最大5 redirect、cross-originへのcredential非転送、streaming byte limit、`content.json`を実装した
- attachment snapshotは `pages/<pageId>/attachments/<attachmentId>/` にmetadata、content manifest、binaryを保存する。known download-link fieldsはmetadataからredactし、失敗時はmetadataを残して `complete: false` にする
- Phase 6を完了し、CLI bundleのAPI/Workflow dry-run、importable runtime、`npm pack --dry-run --json`のrequired/excluded file manifestを検査するscriptと、committed `HEAD`からsource archiveを作るscriptを追加した
- Phase 7を完了し、complete API v2 snapshotのみを入力にするoffline `snapshot.export-markdown` を追加した。出力はpage ID主体のMarkdownとsidecarで、supported storage要素を変換し、未対応macroは明示fallbackとdiagnosticに残す。export rootにはsnapshot treeに基づく人間用の決定的な階層`index.md`も生成する
- Markdown変換は環境変数・credential・ネットワークへ触れず、attachment binaryはID主体のderived outputへcopyする
- Phase 8を完了し、`api.v2.getSpaces`、`api.v2.getSpaceById`、`api.v2.getPages`、`api.v2.getPagesInSpace` をimplementedへ移した。各operationはOpenAPIどおりのpath/query名を受け、listは一cursor pageだけを返す
- OpenAPIで`int64`のpath IDとfilter arrayはdecimal stringとして扱い、filter arrayは既存契約どおりrepeated query parameterへserializeする
- Phase 9を完了し、`api.v2.getLabels`と`api.v2.getLabelPages`をimplementedへ移した。label IDはlist結果から取得するcaller inputであり、labelに紐付くPage listは一cursor pageだけを返す
- `getLabels`のOpenAPIの不整合な`sort` schemaはreviewed `LabelSortOrder`へ正規化し、label/spaceの`int64` filter arrayはdecimal stringとして扱う
- Phase 10を完了し、`api.v2.getPageLabels`と`api.v2.getSpaceLabels`をimplementedへ移した。既知のPage/Spaceからlabel relationを一cursor pageだけ取得できる
- 2操作のendpoint固有prefix enumは公式schemaを保持し、共通の`sort` schema anomalyは既存のreviewed `LabelSortOrder`へ正規化する
- Phase 11を完了し、`api.v2.getAttachmentLabels`と`api.v2.getLabelAttachments`をimplementedへ移した。attachment metadataとlabelから一cursor pageの相互relationを取得できる
- attachment labelのsource `sort` schema anomalyは既存の`LabelSortOrder`へ正規化し、label attachmentのsortは公式`AttachmentSortOrder`を保持する
- Phase 12を完了し、`api.v2.getBlogPosts`と`api.v2.getBlogPostById`をimplementedへ移した。blogpostを一cursor pageで発見し、ID主体で個別取得できる
- blogpost IDとspace ID filterはdecimal stringとし、Blogpost固有のofficial query schemaをそのまま公開する
- Phase 13を完了し、`api.v2.getBlogPostLabels`と`api.v2.getLabelBlogPosts`をimplementedへ移した。BlogpostとLabelの双方向relationを一cursor pageずつ取得できる
- Blogpost labelのsource `sort` schema anomalyは既存の`LabelSortOrder`へ正規化し、label Blogpost側は公式`BlogPostSortOrder`を保持する
- Phase 14を完了し、`api.v2.getCustomContentByType`と`api.v2.getCustomContentById`をimplementedへ移した。typeで一cursor pageを発見し、ID主体で個別取得できる
- global Custom Content listは`space-id`を受けるためSpace専用variantをdeferredとし、likes/comments/properties/versions等も具体的Workflow要件まで拡張しない
- Phase 15を完了し、`miku-confluence.markdown-storage-profile/v1`としてwritable Markdown/Storage subset、完全body eligibility、構造同値性、no-op、reference、title方針を規範化した
- normalized Markdown、equivalence、update diagnostics、update planのJSON Schemaと、eligible update/no-op/unsupported macro fixtureを追加した。Phase 15は契約のみで、write operation、credential、network、PUTを追加していない
- Phase 16を完了し、`page.prepare-markdown-update` をlocal-only Workflowとして追加した。complete snapshotとregular working Markdownからcanonical candidate Storage XML、preview、diff、equivalence、immutable planをatomicに生成する
- prepareは`update`、`no-op`、`blocked`を判定する。digest mismatchは出力前に停止し、blocked時もreview artifactを保存する。environment、credential、fetch、network、PUTには触れない
- Phase 17を完了し、`api.v2.updatePage` をofficial request body metadataから実行可能なguarded API operationへ移した。`UPDATE` permission、`--confirm-destructive`、body-redacted dry-run、single PUT requestを追加した
- generatorは`application/json` request bodyをsource/effective schemaとして保持する。policy、configured permission、confirmationはcredential解決より前に停止し、400/401/403/404/409/429/5xx/timeout/network failureはfake transportで検証した
- Phase 18を完了し、`page.apply-markdown-update`を追加した。exact plan digestと全artifact digestを検証し、updateではprecondition GET、single PUT、postcondition GETを行う。version/base Storage XMLの競合はPUT前に停止し、postcondition divergenceと不確定なwrite failureはretryせずattempt artifactと`unresolved`で終了する
- Phase 19を完了し、`api.v2.createPage`、`page.prepare-markdown-create`、`page.apply-markdown-create`を追加した。create planはspace ID、parent page ID、title、candidate Storage XMLを固定し、applyはexact digest確認後にsingle POSTとcreated pageのStorage re-readを行う。postcondition divergence、不確定なPOST、create responseのIDなし、re-read失敗はretryせずattempt artifactと`unresolved`で終了する。root-level createと接続先サイトへのlive POSTは行っていない
- OpenAPIのcheckが生成時刻だけで常に差分になる問題を修正し、committed provenance timestampを保持して仕様内容だけを比較するようにした
- AI agent状態管理用の `GOAL.md`、`TODO.md`、`DECISIONS.md`、`HANDOFF.md` を初期化した
- `README.md` は状態管理開始前から未追跡だったため、内容を維持したままAI Agent Notesだけを追加した
- 2026-08-05の保守で、4つのplan生成経路に重複していたatomic staging writerを`AtomicArtifactWriter`へ共通化した。公開artifact path・digest・JSON契約は維持し、専用回帰テストを追加した。`npm test`（161 tests）、build、CLI/bundle/runtime smoke、package checkが成功した
- 2026-08-05のAI agent向けCLI改善で、root/config/operations/callのsubcommand help、compactな`operations list --summary`、dry-runから明示承認済みwriteへの導線を追加した。`--version`はsemantic versionだけを出力する。`npm test`（163 tests）、build、CLI/bundle/runtime smoke、package checkが成功した

## Next Action

- Phase 20のscratch-page updateおよび指定parent配下のchild-page create live検証を完了した。通常test、CI、package smokeは接続先サイトへ接続させない。live child pageはdeleteせず接続先サイトに残っている。
- Phase 21を完了した。complete Storage snapshotを正本に、target space/parent配下へsource page ID mappingを固定したcreate-only importをlocal prepareとguarded applyで実装・fake transport検証した。live importは実施していない。Phase 22.1も完了し、page `229480`のsanitized frozen conformance fixtureを基準に、page出自front matter、opaque ID/presentation属性sidecar、loss diagnosticをread-only Markdown exportへ追加した。Phase 22.2aではsidecar v2 baseline block map、`page.inspect-markdown-preservation`、決定的mapping、stale/loss時のfail-closed、preservation ledgerを実装した。Phase 22.2b-1/2でblock/inline presentationをreview-only candidateへ復元した。Phase 22.2cでsidecarをv4へ進め、top-level macro/table/storage nodeをraw fragmentと`confluence-extension`へ分離した。prepareはextension grammar、blockKey、kind/label、source fragment digest、source Storage serialization、unique placementを再検証し、unchanged fragmentだけをcandidateへ再挿入する。Phase 22.2dではこのcandidateをadapter内部のfake portだけでpre-read、one PUT、post-readし、`xml-serializer-exact/v1`でopaque fragmentの最終位置・重複数・内容を検証するpostconditionを追加した。Phase 22.2eの初回characterizationは利用者指定scratch page `786445`だけに限定し、UUID形式`ac:macro-id`付き`info` macroを一件追加した。独立root-only re-readはversion 3でcandidate Storageとbyte-identical、v4 exportはextension/annotationとして再捕捉、no-op preserving prepareは成功した。このevidenceは当該tenantのmacro classのみで、opaque ID一般の書込み許可やpublic preserving applyは追加しない。
- Phase 22.2e-2aとして、`src/core/markdown/opaque-identifier-characterization.ts`にtable `ac:local-id`専用のlocal-only probe candidate／accepted Storage分類器を追加した。byte-identical保持、ID再生成、ID除去、移動/重複、未許可normalizationをfake dataで区別する。CLI/runtime export、live apply、normalization allowlistは追加していない。次のlive table probeはscratch page、fragment、一回のPUTについて利用者の別途明示承認が必要である。
- Phase 22.2e-2bとして、利用者承認済みscratch page `786445`へtop-level tableの`ac:local-id`を一件だけ追加した。version 3→4の独立re-readはcandidate Storageとbyte-identicalだった。temporary probe runnerが混入したliteral separatorは同ページ限定のcleanupで除去し、version 6のroot-only exportはtableをextension/annotationとして再捕捉、preserving prepareはdiagnosticsなしの`no-op`となった。このevidenceは当該tenantの当該table classだけに限定し、opaque identifier一般のwrite allowlistやpublic preserving applyは追加しない。
- Phase 22.2e-2cとして、`src/core/markdown/task-list-identifier-characterization.ts`にtask-list container ID、task ID/UUID、順序、完了状態を比較するlocal-only probe candidate／accepted Storage分類器を追加した。container/task ID変更、ID/UUID欠落、同一identityの順序変更または重複、completion state/本文のみの差分を安全側へ分類する。CLI/runtime export、live apply、normalization allowlistは追加していない。live task-list probeはscratch page、fragment、一回のPUTについて利用者の別途明示承認が必要である。
- Phase 22.2e-2dとして、利用者が明示承認したscratch page `786445`へtop-level task listを一件だけ追加した。version 6→7の独立GETはcontainer ID、task ID/UUID、順序、完了状態、位置、重複数をcandidateどおりに返し、分類結果は`preserved-byte-identical`だった。このevidenceは当該tenantのtask-list classだけに限定し、public preserving apply、opaque identifier一般のwrite allowlist、serializer normalization allowlistは追加しない。run artifactはignored `workplace/live-task-list-786445-20260805-networkretry/`にある。
- Issue #12のPhase 23.1として、`article.prepare-confluence-create`を追加した。restricted YAML front matterの`title`をpage titleへ固定し、対応範囲の本文を既存Markdown/Storage profileでcandidateへ変換するlocal-only immutable planである。applyは常に不可で、画像upload、task-list candidate、language付きcode macro、raw HTMLは対象外またはblockedのままである。詳細は`docs/markdown-article-import-profile.md`を参照する。
- Issue #12のPhase 23.2として、`article.prepare-confluence-create`がseparate top-levelの`- [ ]`/`- [x]` plain-text task listをlocal candidateへ変換する。container ID、task ID、task UUIDはsource digestから決定的に導出し、既存のtask-list identifier characterizationで候補を検証する。これは当該tenant・task-list class限定のevidenceに基づくlocal planのみであり、live apply、general identifier allowlist、serializer normalization allowlistは追加していない。
- Issue #12のPhase 23.3aとして、`src/core/markdown/code-macro-characterization.ts`にdocumented `code` macro、language parameter、plain-text bodyのlocal candidateとaccepted Storage classifierを追加した。language alias mapはcandidate作成用であり、serializationまたはlanguageが変化すれば未承認のnon-preserving outcomeとなる。Cloud tenantでlanguage付きfenced codeを許可するには、対象scratch page・fragment・一回のPUTを明示した別承認のlive probeが必要である。
- Issue #12のPhase 23.3bとして、利用者が明示承認したscratch page `786445`へTypeScript→`javascript`の短いCode Block macroを一件だけ追加した。version 7→8の独立GETはmacro name、language、plain-text bodyを保持した一方、`ac:macro-id`と`ac:schema-version="1"`を付加して直列化を変化させた。分類は`preserved-semantically-normalized`であり、この一件のtenant evidenceはserializer normalization allowlist、language付きarticle code conversion、live applyを許可しない。run artifactはignored `workplace/live-code-macro-786445-20260805-networkretry/`にある。
- Issue #12のPhase 23.4として、相対PNG/JPEG/GIF/WebPを記事ディレクトリ内のnon-symlink regular fileに限定してresolveし、signature、byte limit、SHA-256、Storage attachment referenceをimmutable manifestへ記録するlocal-only実装を追加した。公式Cloud REST API v1の`POST /wiki/rest/api/content/{pageId}/child/attachment` multipart createと`X-Atlassian-Token: nocheck`をtransport contractへ固定し、v2 `getPageAttachments` read-back、remote filename duplicate preflight、UPDATE permission、no retry/rollbackを12eの必須条件とした。request assemblerはfake transportでのみ検証され、HTTP implementation、catalog operation、article candidate containing images、live uploadは未追加である。次はPhase 23.5で画像候補を含むexact planとguarded applyをlocal fake portで実装する。live create/uploadにはfresh targetと利用者の別途明示承認が必要である。
- Issue #12のPhase 23.5aとして、単独段落の相対画像だけをdeterministic internal markerへ置換して既存のsafe Markdown rendererに渡し、生成されたmarker paragraphをmanifest-boundの`ac:image` Storage fragmentへ一回だけ戻すlocal candidateを追加した。`image-candidates.json`はfilename/path/source location/reference digestのみを保持する。inline/list/table/code fence image syntaxは添付として検出せず、既存profileのunsupported contentとしてfail-closedにする。画像付きplanもcandidate Storageをreview可能にするが、applyEligibleはfalseのままである。次はPhase 23.5bでexact plan verification、page create、remote duplicate preflight、v1 upload、v2 read-back、partial attemptをfake portで実装する。live create/uploadにはfresh targetと利用者の別途明示承認が必要である。
- Issue #12のPhase 23.5b-1として、v2 page attachment listをpureに検査するpreflight/read-back classifierを追加した。preflightは同名current attachmentをduplicateとして止め、post-uploadはbaselineにないdecimal IDの一致するfilename/mediaType recordが一件だけあることを要求する。malformed、archived、media mismatch、0件/複数件はfail-closedである。HTTP/apply/live uploadは未追加で、次は23.5b-2のattempt orchestrationをfake portで実装する。
- Issue #12のPhase 23.5b-2aとして、fake port上のone-shot create orchestrationを追加した。page createの直後と全attachment処理後に、page ID、title、current status、candidate Storageを完全一致でread-backする。各attachmentはv2 duplicate preflight、v1 upload一回、v2 exact read-backの順に進み、page作成後の失敗は`partial`、作成要求の失敗またはpage ID欠落は`unresolved`として停止する。retry/rollback、filesystem attempt artifact、HTTP実装、catalog/public apply、live create/uploadは追加していない。次は23.5b-2bとして、exact plan/manifest/transport digestの再検証とatomic attempt artifactをguarded product boundaryへ追加する。
- Issue #12のPhase 23.5b-2bとして、unregistered fake portだけを受けるguarded article applyを追加した。attempt directoryを作る前に、RFC 8785 plan digest、全artifact digest、元article source digest、再検査したimage manifest、再生成したimage candidate/candidate Storage、現在のattachment transport contractを完全照合する。成功/partial/unresolvedはいずれもatomicなattempt/postcondition artifactへpage ID、attachment ID、manifest/transport digest、request countを記録する。task listはtenant限定evidenceのままblockedであり、HTTP、catalog/public operation、configuration lookup、live create/uploadは未追加である。次は23.5b-2cとして、CREATE+UPDATE/confirmationとv1 multipart HTTP portを別途設計する。
- Issue #12のPhase 23.5b-2cとして、`article.apply-confluence-create`をpublic catalog/CLI/runtime operationへ接続した。b-2bのimmutable plan、元article/attachment、manifest、candidate Storage、transport contractの再検査とatomic attempt artifactを保ち、call-levelとconfigured local permissionの双方でCREATE+UPDATE、さらに`--confirm-destructive`を要求する。page create/read-backとv2 attachment duplicate/read-backは既存の検査を使い、attachment createだけをreview済みv1 multipart HTTP adapterで一回送信する。adapterは`FormData`のboundaryを明示せず、redirect/retry/rollbackを行わない。fake transport testで全request順序、form parts、403時のpartial/no-retry、dual permission、dry-runを固定した。live create/uploadは一切実行していない。次の23.5b-2dはfresh targetと利用者の明示承認がある場合だけのend-to-end characterizationであり、task-list/language-codeの境界や自動cleanupを広げない。

## Relevant Files

- `README.md`: 製品構想と現在のPlanning状態
- `PLAN.md`: API v2忠実層を土台にIssue #4 Workflowを作る実装順、契約、構成、検証ゲート
- `docs/README.md`: Phase 0契約文書の入口と読む順序
- `docs/schemas/`: Workflow入力、snapshot、diagnosticsのJSON Schema
- `test/fixtures/contracts/`: API envelopeと最小snapshotの契約fixture
- `package.json`: build、test、CLI smoke、OpenAPI maintenance command
- `src/core/operation-catalog.ts`: generated metadata、policy、Workflowを統合するcatalog
- `src/cli.ts`: metadata command、API faithful call、Workflow callのCLI entrypoint
- `scripts/update-confluence-openapi.mjs`: 明示的なOpenAPI取得・正規化・差分検出
- `src/adapters/confluence-v2/`: Access Context、Basic auth、request builder、HTTP executor、redaction
- `src/core/json.ts`: lossless JSON serializer。API responseを通常の `JSON.stringify` に通さない
- `src/product.ts`: call-level permission、dry-run、adapter invocationを接続するProduct Core
- `src/adapters/confluence-v2/pagination.ts`: Workflow専用のnext link検証とbounded iteration
- `src/adapters/confluence-v2/attachment-download.ts`: initial link検証、redirect credential分離、streaming download
- `src/core/workflows/export-subtree.ts`: Workflow input、BFS traversal、API operation port、partial snapshot判定
- `src/adapters/filesystem/snapshot-writer.ts`: page ID artifact write、staging、existing output拒否、finalize
- `src/adapters/filesystem/markdown-export.ts`: complete snapshotの安全な検証、atomic derived Markdown output、attachment copy
- `src/core/markdown/storage-to-markdown.ts`: storage XML DOM parserとsupported Markdown変換、明示fallback
- `docs/markdown-export-format.md`: Markdown派生出力の公開filesystem契約
- `docs/markdown-storage-write-profile.md`: Phase 15のnormative writable subsetと、Phase 16の実装済みlocal prepare artifact契約
- `docs/schemas/markdown-*.schema.json`: normalized tree、equivalence、diagnostics、update plan、attempt/postconditionの機械可読契約
- `test/fixtures/contracts/markdown-update/`: eligible update、no-op、unsupported macroの規範fixture
- `test/unit/phase15-contracts.test.ts`: artifact digest、plan digest、分類、supported node familyの契約検証
- `src/core/markdown/markdown-storage-profile.ts`: profile v1のparser、validator、canonical renderer、構造比較
- `src/adapters/filesystem/markdown-update-prepare.ts`: complete snapshot検証、immutable update plan artifact、atomic writer
- `src/core/workflows/prepare-markdown-update.ts`: local prepare input parserとdry-run contract
- `test/unit/prepare-markdown-update.test.ts`: update/no-op/blocked/digest mismatchのoffline検証
- `src/core/workflows/apply-markdown-update.ts`: reviewed plan digest inputとdry-run contract
- `src/adapters/filesystem/markdown-update-apply.ts`: artifact verification、pre/postcondition、attempt artifact writer
- `test/unit/apply-markdown-update.test.ts`: guarded apply、conflict、divergence、no-op、no-retryのfake transport検証
- `src/adapters/filesystem/markdown-create-prepare.ts`: child-page immutable create plan、candidate Storage XML、atomic writer
- `src/adapters/filesystem/markdown-create-apply.ts`: create plan/artifact verification、single POST、created-page re-read、attempt artifact writer
- `src/adapters/filesystem/snapshot-import-prepare.ts`: complete Storage snapshot検証、source tree/mapping固定、immutable import plan writer
- `src/adapters/filesystem/snapshot-import-apply.ts`: plan/artifact検証、topological create/re-read、accepted Storageとpartial attempt writer
- `docs/snapshot-import-format.md`: create-only importの対象、入力、review/apply、artifact、partial outcome契約
- `test/unit/snapshot-import-workflow.test.ts`: 3階層mapping、postcondition、partial/no-retry、confirmation、tamper、attachment/tree拒否のfake transport検証
- `src/core/markdown/storage-to-markdown.ts`: Storage annotation抽出、presentation属性sidecar用のdiagnostic
- `src/adapters/filesystem/markdown-export.ts`: `mikuConfluence` front matter、page属性sidecar、sidecar digest出力
- `docs/markdown-export-format.md`, `docs/schemas/markdown-page-attributes.schema.json`: front matterとpage.attributesの公開契約
- `docs/markdown-storage-preservation-design.md`: Phase 22.2のclean Markdown、sidecar v4、block/inline/opaque mapping、loss/stale、feature境界、postcondition設計
- `src/core/markdown/preservation.ts`, `src/adapters/filesystem/markdown-preservation-inspect.ts`: sidecar v4 baseline block/inline range/raw fragment、front matter/sidecar検証、local mapping/ledger artifact writer
- `test/unit/markdown-preservation-inspection.test.ts`: edited/ambiguous/staleとpage `229480` fixtureのlocal-only inspection検証
- `src/core/markdown/block-presentation.ts`, `src/adapters/filesystem/markdown-preserving-update-prepare.ts`: typed block style parser、source-style再検査、candidate復元/projection、review-only preserving plan
- `src/adapters/filesystem/markdown-preserving-update-apply.ts`: public CLIへ露出しないfake-port専用のpreserving apply / opaque postcondition検証
- `test/unit/markdown-preserving-update-prepare.test.ts`: block属性candidate、unknown style block、`229480` no-opの回帰検証
- `test/unit/apply-markdown-preserving-update.test.ts`: one fake PUT、opaque fragment postcondition、divergence/no-retryの検証
- `workplace/live-preservation-786445-phase22e/run-record.md`: Phase 22.2e scratch-page macro-ID characterizationの非秘密run record（ignored）
- `test/fixtures/contracts/conformance-page-229480/`: 利用者指定pageを基にしたsanitized frozen content-fidelity fixture
- `/private/tmp/miku-confluence-page-229480-snapshot-20260804`: 利用者指定page `229480`のread-only root-only snapshot（非trackedの観察用）
- `/private/tmp/miku-confluence-page-229480-markdown-20260804`: 同snapshotの派生Markdownとunsupported diagnostics（非trackedの観察用）
- `test/unit/create-page-operation.test.ts`, `test/unit/markdown-create-workflow.test.ts`: guarded POSTとcreate workflowのfake transport検証
- `docs/live-write-runbook.md`: Phase 20の対象固定、one-time update/create、conflict、stop条件、non-secret run record
- `src/generated/confluence-v2-operations.ts`: `updatePage`を含むfixed OpenAPI metadataとrequest body schema
- `src/adapters/confluence-v2/request-builder.ts`: path/queryに加えregistered JSON request bodyの検証・serialise
- `src/product.ts`: `UPDATE` permission、confirmation、body-redacted dry-runのgate
- `test/unit/update-page-operation.test.ts`: guarded PUTとHTTP/timeout/network diagnosticsのfake transport検証
- `docs/markdown-article-import-profile.md`: Issue #12のarticle profile、12d attachment contract、12eのapply boundary
- `src/adapters/filesystem/article-attachment-manifest.ts`: relative imageのsafe resolve、signature検査、digest-bound manifest
- `src/core/markdown/article-attachment-contract.ts`, `src/core/markdown/article-attachment-upload.ts`: v1 multipart request contractとone-shot fake transport primitive
- `src/adapters/filesystem/article-import-prepare.ts`: article candidateへのimage marker replacementとimmutable image-candidates artifact
- `src/core/markdown/article-attachment-readback.ts`, `test/unit/article-attachment-readback.test.ts`: v2 attachment listのduplicate preflightとexact post-upload read-back classifier
- `test/unit/article-attachment-contract.test.ts`, `test/unit/article-import-workflow.test.ts`: manifest、unsafe path、source digest、single delegation、workflow blockerの回帰検証
- `scripts/cli-smoke.mjs`, `scripts/runtime-smoke.mjs`, `scripts/pack-check.mjs`, `scripts/create-source-archive.mjs`: Phase 6の配布検証とsource archive
- `GOAL.md`: プロジェクト全体の目的、完了条件、停止条件
- `TODO.md`: 段階計画と現在の次作業
- `DECISIONS.md`: 合意済みのアーキテクチャ、安全性、参照プロジェクト
- `../miku-readfile`: miku-soft main applicationの構造参照
- `../backlog-api`: ネットワークAPI CLIの安全設計参照

## Watch Outs

- `README.md` は未追跡の利用者作成ファイルとして扱い、上書きや破棄をしない
- GitHub repository、push、PR、ReleaseなどのGitHub操作は人間が担当する
- 接続先サイトへの書込み・削除や認証情報ファイル作成は、利用者の明示的な依頼なしに行わない

## Last Verification

- 2026-08-03: Phase 0契約文書、JSON Schema、fixtureを作成。全JSONの構文、文書内相対リンク、入力既定値とmanifestの一致、API envelopeとpage artifactの一致、storage本文のbyte一致、diagnostic code一覧、公式OpenAPIの4 operation・scope・deprecated endpoint・SHA-256を検査
- 2026-08-03: Phase 1で `npm test`（8 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功
- 2026-08-03: Phase 2で `npm test`（18 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。全adapter testはcanary credentialとinjected fake fetchだけを使用
- 2026-08-03: Phase 3で `npm test`（31 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。全CLI・pagination testはcanary credentialとinjected fake fetchだけを使用
- 2026-08-03: Phase 4で `npm test`（37 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。BFS、child cursor、stable child order、non-page child、duplicate/cycle partial snapshot、storage byte preservation、CLI workflowをinjected API caller/fake fetchだけで検証した
- 2026-08-04: Phase 5で `npm test`（41 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。attachment metadata cursor、createdAt順、metadata download-link redaction、binary streaming、byte-limit partial snapshot、cross-origin redirectへのcredential非転送をinjected port/fake fetchだけで検証した
- 2026-08-04: Phase 6で `npm test`（41 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功
- 2026-08-04: Phase 7で `npm test`（48 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。user-authorized local live snapshotをbundleでoffline Markdown変換し、1 page・warning 0・attachment 0を確認した。本文・credentialは出力へ表示していない
- 2026-08-04: Phase 8で `npm test`（53 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。bundleのuser-authorized read-only live smokeで `getSpaces`、`getSpaceById`、`getPages`、`getPagesInSpace` がすべてHTTP 200となり、list結果は各1件を確認した。本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 9で `npm test`（56 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。bundleのuser-authorized read-only live smokeで `getLabels`はHTTP 200・1件、取得したlabel IDを表示せず渡した`getLabelPages`はHTTP 200・0件となった。本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 10で `npm test`（58 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。bundleのuser-authorized read-only live smokeで `getPageLabels`はHTTP 200・0件、`getSpaceLabels`はHTTP 200・1件となった。本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 11で `npm test`（60 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。bundleのuser-authorized read-only live smokeで、表示しないlabel IDを渡した`getLabelAttachments`はHTTP 200・0件となった。attachment→labelはfake transportとbundle dry-runで確認済みである。本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 12で `npm test`（62 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。bundleのuser-authorized read-only live smokeで `getBlogPosts`はHTTP 200・0件となった。blogpost個別取得はfake transportとbundle dry-runで確認済みである。本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 13で `npm test`（64 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。bundleのuser-authorized read-only live smokeで、表示しないlabel IDを渡した`getLabelBlogPosts`はHTTP 200・0件となった。Blogpost→labelはfake transportとbundle catalog/dry-runで確認済みである。本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 14で `npm test`（66 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi` が成功。Custom Content list/getのURLとschemaはfake transportとbundle catalog/dry-runで確認した。bundleのuser-authorized read-only live smokeは未登録の検証用typeに対して想定どおりHTTP 400となり、credential読込、API到達、HTTP error診断化までを確認した。成功データ取得とは扱わず、本文、ID、credentialは出力へ表示していない
- 2026-08-04: Phase 15で `npm test`（70 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check` が成功。4 JSON Schemaとeligible update/no-op/unsupported macro fixtureのJSON構文、artifact SHA-256、RFC 8785対象plan digest、構造同値性分類、supported node family、candidate XML parseを検証した。credential、環境変数、network、接続先サイトへのwriteは使用していない
- 2026-08-04: Phase 16で `npm test`（79 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check` が成功。profile v1のMarkdown/Storage相互変換、canonical candidate、update/no-op/blocked判定、digest mismatch、incomplete snapshot、page mismatch、working Markdown非変更、atomic artifact output、CLIのempty environment/fetch-canaryを検証した。credential、環境変数、network、接続先サイトへのPUTは使用していない
- 2026-08-04: Phase 17で `npm test`（92 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、`npm run check:openapi` が成功。公式OpenAPI由来の`updatePage` JSON request body metadata、`UPDATE` permission、明示confirmation、body-redacted dry-run、HTTP/timeout/network failure診断を検証した。PUTはinjected fake transportだけで実行し、接続先サイトへのPUTは行っていない
- 2026-08-04: Phase 18で `npm test`（101 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、`npm run check:openapi` が成功。plan/artifact digest、precondition version/base Storage conflict、single PUT、postcondition divergence、no-op、uncertain write failureのno-retryをinjected fake transportで検証した。接続先サイトへのPUTは行っていない
- 2026-08-04: Phase 19で `npm test`（116 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、公式sourceへの `npm run check:openapi`、`git diff --check` が成功。official `createPage` request body、CREATE/confirmation、body-redacted dry-run、immutable create plan/artifact digest、single POST、returned page IDのStorage re-read、postcondition divergence、uncertain POSTのno-retryをinjected fake transportで検証した。接続先サイトへのPOSTは行っていない
- 2026-08-04: Phase 20のlive write準備として `docs/live-write-runbook.md` を追加し、scratch update、dedicated-space child create、version conflict、server normalization、stop条件を対象固定で文書化した。`npm test`（116 tests）、`npm run build`、CLI/runtime smoke、package check、source archive生成、`git diff --check` が成功し、tracked sourceのcredential-pattern scanはtoken手順書の明示placeholderを除いて検出0だった。対象未指定のため接続先サイトへのPUT/POSTは行っていない
- 2026-08-04: 利用者指定scratch pageのPhase 20 live updateを実行した。root-only exportはcompleteで、no-op applyはrequest count 0、eligible updateはprecondition GET・one PUT・postcondition GETの3 requestで成功した。accepted Storage/Markdownはcandidate/workingとbyte-identicalだった。次に同じstale planを新しいattempt directoryで一回だけapplyし、precondition GETの後に`VERSION_CONFLICT`でblockedとなりPUTが発行されないことを確認した。live child-page createは専用space/parent未指定のため実行していない
- 2026-08-04: 利用者が同じscratch pageをcreate parentとして明示したため、snapshotから確認したspaceとparentをimmutable planへ固定してlive child-page createを実行した。one POSTとcreated IDのStorage re-readの2 requestで`created`となり、candidate/working/acceptedはbyte-identicalだった。create結果とattempt artifactをignored `workplace/`へ保存し、child pageのdeleteは実行していない
- 2026-08-04: Phase 21で`snapshot.prepare-import`と`snapshot.apply-import`を実装した。completeかつcurrent pinned OpenAPI digestのpage-only Storage snapshotを検証し、source root/target space/target parent/source treeをRFC 8785 digest-bound planへ固定する。applyはCREATE permission、confirmation、exact digest後にsource親子順のone POST + one Storage re-readを行い、byte-identical postcondition、source->target mapping、partial/unresolved attemptを記録する。attachment、Storage page/attachment reference、update/delete/retry/rollbackは拒否または対象外である。`npm test`（122 tests）、`npm run build`、CLI/runtime smoke、package check、`git diff --check` が成功し、接続先サイトへは接続していない
- 2026-08-04: 利用者指定page `229480`をread-only API v2 Storage取得し、root-only snapshot（1 page、attachment 0）と派生Markdownを作成した。heading/paragraph/bold/italic/strike/code/list/link/blockquoteはMarkdown化された。underline、sub/sup、task list、table、status/info macroは明示Storage fallback（7 warnings）となった。font size、indent、alignment、foreground/background colorは派生Markdownで表現が失われるがdiagnosticがないため、Phase 22でloss diagnosticsを最優先とする。接続先サイトへのwriteは行っていない
- 2026-08-04: Phase 22.1でsanitized conformance fixture、`mikuConfluence` front matter、`page.attributes.json` sidecarを追加した。sidecarはsource Storage digest/version、`local-id`、`ac:local-id`、`ac:macro-id`、recognised presentation属性を保存し、通常Markdownに表せないfont size/indent/alignment/color/backgroundはpath・属性名付きwarningにする。実ページsnapshotのlocal再変換ではopaque ID 50件とpresentation属性7件を保存し、`snapshot.prepare-import`も1 page create planをlocal-onlyで作成できた。`npm test`（123 tests）、build、CLI/runtime smoke、package check、`git diff --check`が成功し、接続先サイトへのwriteは行っていない
- 2026-08-05: Issue #12 Phase 23.4で `npm test`（192 tests）、`npm run build`、CLI/bundle/runtime smoke、package check、`npm run check:openapi`、`git diff --check` が成功した。公式v1 attachment create資料とv2 attachment read資料を確認し、testはtemporary filesとinjected fake transportだけを使用した。接続先サイトへのpage create、attachment upload、deleteは行っていない。commit: `dab7a18`.
- 2026-08-05: Issue #12 Phase 23.5aで `npm test`（194 tests）、`npm run build`、CLI/bundle/runtime smoke、package check、`npm run check:openapi`、`git diff --check` が成功した。testはtemporary local image filesとfake transportだけを使用した。接続先サイトへのpage create、attachment upload、deleteは行っていない。
- 2026-08-05: Issue #12 Phase 23.5b-1で `npm test`（199 tests）、`npm run build`、CLI/bundle/runtime smoke、package check、`npm run check:openapi`、`git diff --check` が成功した。testはpure fake v2 list dataだけを使用し、接続先サイトへのpage create、attachment upload、deleteは行っていない。
- 2026-08-05: Issue #12 Phase 23.5b-2aで `npm test`（202 tests）、`npm run build`、CLI/bundle/runtime smoke、package check、`npm run check:openapi`、`git diff --check` が成功した。testはinjected fake portだけを使用し、接続先サイトへのpage create、attachment upload、deleteは行っていない。
- 2026-08-05: Issue #12 Phase 23.5b-2bで `npm test`（206 tests）、`npm run build`、CLI/bundle/runtime smoke、package check、`npm run check:openapi`、`git diff --check` が成功した。testはtemporary local image filesとinjected fake portだけを使用し、接続先サイトへのpage create、attachment upload、deleteは行っていない。
- 2026-08-06: Issue #12 Phase 23.5b-2cで `npm test`（212 tests）、`npm run build`、CLI/bundle/runtime smoke、package check、`npm run check:openapi`、`git diff --check`、article schema JSON parseが成功した。testはtemporary local image filesとinjected fake fetchだけを使用し、public applyのCREATE+UPDATE/confirmation、one-shot v1 multipart form、v2 read-back、403 partial/no-retryを検証した。接続先サイトへのpage create、attachment upload、deleteは行っていない。
