import {
  addImports,
  addPlugin,
  addServerHandler,
  addServerImports,
  addTemplate,
  createResolver,
  resolveAlias,
  resolveFiles,
  type Resolver,
} from '@nuxt/kit'
import { isAbsolute, relative } from 'pathe'
import type { RouterMethod } from 'h3'
import type { Nuxt, ResolvedNuxtTemplate } from 'nuxt/schema'
import type { ModuleOptions } from './types/options'
import { defu } from 'defu'
import { defaultOptions, fileExists, logger, validateOptions } from './helpers'
import micromatch from 'micromatch'
import { ConsolePrompt } from './ConsolePrompt'
import type { StaticTemplate } from './templates/defineTemplate'
import {
  COMPOSABLES,
  SERVER_UTILS,
  type ComposableName,
  type ServerUtilName,
} from './imports'

type WithRequired<T, K extends keyof T> = T & { [P in K]-?: T[P] }

type RequiredModuleOptions = WithRequired<
  ModuleOptions,
  keyof typeof defaultOptions
>

type ModuleHelperResolvers = {
  /**
   * Resolver for paths relative to the module root.
   */
  module: Resolver

  /**
   * Resolve relative to the app's server directory.
   */
  server: Resolver

  /**
   * Resolve relative to the Nuxt src folder.
   */
  src: Resolver

  /**
   * Resolve relative to the Nuxt app directory.
   */
  app: Resolver

  /**
   * Resolve relative to the Nuxt root.
   *
   * Should be where nuxt.config.ts is located.
   */
  root: Resolver
}

type ModuleHelperPaths = {
  runtimeTypes: string
  root: string
  nuxtConfig: string
  serverDir: string
  schema: string
  serverOptions: string | null
  clientOptions: string | null
  moduleBuildDir: string
  moduleTypesDir: string
}

export class ModuleHelper {
  public readonly resolvers: ModuleHelperResolvers
  public readonly paths: ModuleHelperPaths

  public readonly isDev: boolean
  public readonly isPrepare: boolean

  public readonly options: RequiredModuleOptions

  public readonly prompt: ConsolePrompt = new ConsolePrompt()

  private tsPaths: Record<string, string> = {}

  constructor(
    public readonly nuxt: Nuxt,
    moduleUrl: string,
    options: ModuleOptions,
  ) {
    this.isPrepare = nuxt.options._prepare
    this.isDev = nuxt.options.dev

    const isModuleBuild =
      process.env.PLAYGROUND_MODULE_BUILD === 'true' && this.isPrepare

    const mergedOptions = defu(
      {},
      options,
      defaultOptions,
    ) as RequiredModuleOptions

    // Add sane default for the autoImportPatterns option.
    // We don't want to add them to the default options, because defu would
    // merge the array with the array provided by the user.
    if (!mergedOptions.autoImportPatterns) {
      mergedOptions.autoImportPatterns = [
        '~~/**/*.{gql,graphql}',
        '~/**/*.{gql,graphql}',
        '!node_modules',
      ]
    }
    // When running dev:prepare during module development we have to "fake"
    // options to use the playground.
    if (isModuleBuild) {
      mergedOptions.graphqlEndpoint = 'http://localhost'
      mergedOptions.downloadSchema = false
      mergedOptions.schemaPath = '~~/schema.graphql'
      mergedOptions.autoImportPatterns = [
        '~~/playground/**/*.{gql,graphql}',
        '!node_modules',
      ]
    }

    if (!mergedOptions.graphqlEndpoint) {
      const graphqlEndpoint =
        process.env.NUXT_GRAPHQL_MIDDLEWARE_GRAPHQL_ENDPOINT
      if (!graphqlEndpoint) {
        throw new Error(
          'Missing GraphQL endpoint in module build. Please either provide the endpoint via "graphqlMiddleware.graphqlEndpoint" in nuxt.config.ts or via "NUXT_GRAPHQL_MIDDLEWARE_GRAPHQL_ENDPOINT" environment variable.',
        )
      }
      mergedOptions.graphqlEndpoint = graphqlEndpoint
    }

    // Gather all aliases for each layer.
    const layerAliases = nuxt.options._layers.map((layer) => {
      // @see https://nuxt.com/docs/api/nuxt-config#alias
      return {
        '~~': layer.config.rootDir,
        '@@': layer.config.rootDir,
        '~': layer.config.srcDir,
        '@': layer.config.srcDir,
        // Merge any additional aliases defined by the layer.
        // Must be last so that the layer may override the "default" aliases.
        ...(layer.config.alias || {}),
      }
    })

    // Resolver for the root directory.
    const srcResolver = createResolver(nuxt.options.srcDir)
    const rootResolver = createResolver(nuxt.options.rootDir)

    mergedOptions.autoImportPatterns = (mergedOptions.autoImportPatterns || [])
      .flatMap((pattern) => {
        if (pattern.startsWith('!') || isAbsolute(pattern)) {
          // Skip resolving for ignore patterns or absolute paths.
          return pattern
        } else if (pattern.startsWith('~') || pattern.startsWith('@')) {
          // Any of the internal Nuxt aliases need to be resolved for each layer.
          // @see https://nuxt.com/docs/api/nuxt-config#alias
          return layerAliases.map((aliases) => resolveAlias(pattern, aliases))
        }

        // The path starts with a dot, so we resolve it relative to the app root
        // directory, which is where the nuxt.config.ts file is located.
        return rootResolver.resolve(pattern)
      })
      .map((pattern) => {
        // Remove useless extension patterns. These only make sense when
        // actually targeting more than one extension.
        return pattern
          .replace('.{graphql}', '.graphql')
          .replace('.{gql}', '.gql')
      })

    this.options = mergedOptions as RequiredModuleOptions

    // Will throw an error if the options are not valid.
    if (!nuxt.options._prepare) {
      validateOptions(this.options)
    }

    this.resolvers = {
      module: createResolver(moduleUrl),
      server: createResolver(nuxt.options.serverDir),
      src: srcResolver,
      app: createResolver(nuxt.options.dir.app),
      root: rootResolver,
    }

    this.paths = {
      runtimeTypes: '',
      root: nuxt.options.rootDir,
      nuxtConfig: this.resolvers.root.resolve('nuxt.config.ts'),
      serverDir: nuxt.options.serverDir,
      schema: this.resolvers.root.resolve(
        resolveAlias(this.options.schemaPath),
      ),
      serverOptions: '',
      clientOptions: this.findClientOptions(),
      moduleBuildDir: nuxt.options.buildDir + '/nuxt-graphql-middleware',
      moduleTypesDir: nuxt.options.buildDir + '/graphql-operations',
    }

    // This path needs to be built afterwards since the method we call
    // depends on a value of this.paths.
    this.paths.runtimeTypes = this.toModuleBuildRelative(
      this.resolvers.module.resolve('./runtime/types.ts'),
    )

    this.paths.serverOptions = this.findServerOptions()
  }

  /**
   * Whether the schema should be downloaded.
   */
  public shouldDownloadSchema(): boolean {
    if (this.options.downloadSchema === 'dev-only') {
      return this.isDev
    }

    return this.options.downloadSchema
  }

  /**
   * Find a file across all Nuxt layers. The first layer (main app) takes
   * precedence over extended layers.
   */
  private findInLayers(
    fileName: string,
    getDir: (layer: (typeof this.nuxt.options._layers)[number]) => string,
  ): string | null {
    for (const layer of this.nuxt.options._layers) {
      const dir = getDir(layer)
      const resolver = createResolver(dir)
      const found = fileExists(resolver.resolve(fileName))
      if (found) {
        return found
      }
    }
    return null
  }

  private findServerOptions(): string | null {
    const found = this.findInLayers(
      'graphqlMiddleware.serverOptions',
      (layer) => layer.config.serverDir ?? layer.config.rootDir + '/server',
    )

    if (found) {
      return found
    }

    // Check for previous locations of the server options file that are not
    // supported anymore.
    const candidates: string[] = [
      this.resolvers.root.resolve('graphqlMiddleware.serverOptions'),
      this.resolvers.root.resolve('app/graphqlMiddleware.serverOptions'),
      this.resolvers.src.resolve('graphqlMiddleware.serverOptions'),
    ]

    for (let i = 0; i < candidates.length; i++) {
      const path = candidates[i]
      const filePath = fileExists(path)

      // File exists. Throw an error so that module users can migrate.
      if (filePath) {
        throw new Error(
          `The graphqlMiddleware.serverOptions file should be placed in Nuxt's <serverDir> ("${this.paths.serverDir}/graphqlMiddleware.serverOptions.ts").`,
        )
      }
    }

    if (!this.isPrepare) {
      logger.info('No graphqlMiddleware.serverOptions file found.')
    }
    return null
  }

  private findClientOptions(): string | null {
    return this.findInLayers(
      'graphqlMiddleware.clientOptions',
      (layer) => layer.config.appDir ?? layer.config.srcDir,
    )
  }

  /**
   * Transform the path relative to the module's build directory.
   *
   * @param path - The absolute path.
   *
   * @returns The path relative to the module's build directory.
   */
  public toModuleBuildRelative(path: string): string {
    return relative(this.paths.moduleBuildDir, path)
  }

  /**
   * Transform the path relative to the Nuxt build directory.
   *
   * @param path - The absolute path.
   *
   * @returns The path relative to the module's build directory.
   */
  public toBuildRelative(path: string): string {
    return relative(this.nuxt.options.buildDir, path)
  }

  /**
   * Get all file paths that match the import patterns.
   */
  public async getImportPatternFiles(): Promise<string[]> {
    return resolveFiles(
      this.nuxt.options.srcDir,
      this.options.autoImportPatterns,
    )
  }

  public matchesImportPattern(filePath: string): boolean {
    // Check if the file path exists as a literal string in the patterns array.
    if (this.options.autoImportPatterns.includes(filePath)) {
      return true
    }

    // micromatch.isMatch with an array returns true if *any* pattern matches.
    // A negated pattern (e.g. "!node_modules") matches every path that does
    // not equal it, which would make every file match. Split the patterns and
    // apply proper include/exclude semantics instead.
    const include: string[] = []
    const exclude: string[] = []
    for (const pattern of this.options.autoImportPatterns) {
      if (pattern.startsWith('!')) {
        // Like getImportPatternFiles(), resolve exclude patterns relative to
        // the source directory and also exclude everything inside them.
        const resolved = this.resolvers.src.resolve(pattern.slice(1))
        exclude.push(resolved, resolved + '/**')
      } else {
        include.push(pattern)
      }
    }

    return (
      micromatch.isMatch(filePath, include) &&
      !micromatch.isMatch(filePath, exclude)
    )
  }

  public addAlias(name: string, path: string) {
    this.nuxt.options.alias[name] = path

    // In our case, the name of the alias corresponds to a folder in the build
    // dir with the same name (minus the #).
    const pathFromName = `./${name.substring(1)}`

    this.tsPaths[name] = pathFromName
    this.tsPaths[name + '/*'] = pathFromName + '/*'

    // Add the alias as an external so that the nitro server build doesn't fail.
    this.inlineNitroExternals(name)
  }

  /**
   * Nuxt adds the transpiled paths to `externals.inline` on Nitro v2 and to
   * `noExternals` on Nitro v3.
   */
  public inlineNitroExternals(arg: ResolvedNuxtTemplate | string) {
    const path = typeof arg === 'string' ? arg : arg.dst
    this.transpile(path)
  }

  public transpile(path: string) {
    this.nuxt.options.build.transpile.push(path)
  }

  public applyBuildConfig() {
    // Currently needed due to a bug in Nuxt that does not add aliases for
    // nitro. As this has happened before in the past, let's leave it so that
    // we are guaranteed to have these aliases also for server types.
    this.nuxt.options.nitro.typescript ||= {}
    this.nuxt.options.nitro.typescript.tsConfig ||= {}
    this.nuxt.options.nitro.typescript.tsConfig.compilerOptions ||= {}
    this.nuxt.options.nitro.typescript.tsConfig.compilerOptions.paths ||= {}

    this.nuxt.options.typescript.tsConfig ||= {}
    this.nuxt.options.typescript.tsConfig.compilerOptions ||= {}
    this.nuxt.options.typescript.tsConfig.compilerOptions.paths ||= {}

    for (const [name, path] of Object.entries(this.tsPaths)) {
      this.nuxt.options.nitro.typescript.tsConfig.compilerOptions.paths[name] =
        [path]
      this.nuxt.options.typescript.tsConfig.compilerOptions.paths[name] = [path]
    }
  }

  public processTemplate(path: string, content: string) {
    if (path.includes('graphql-operations/') || path.endsWith('.graphql')) {
      return content.trim()
    }
    const name = path.split('/')[1]
    return `/*
 * @see [Documentation](https://nuxt-graphql-middleware.dulnan.net/advanced/templates#${name})
 */
${content.trim()}`
  }

  public addTemplate(template: StaticTemplate) {
    if (template.build) {
      const content = this.processTemplate(
        template.options.path,
        template.build(this),
      )
      addTemplate({
        filename: template.options.path + '.js',
        write: true,
        getContents: () => content,
      })
    }
    if (template.buildTypes) {
      const content = this.processTemplate(
        template.options.path,
        template.buildTypes(this),
      )
      const filename = (template.options.path + '.d.ts') as `${string}.d.ts`
      this.registerTypeTemplate(
        filename,
        () => content,
        template.options.context,
      )
    }
  }

  /**
   * Register a type template without adding to globalTypeFiles.
   *
   * Uses addTemplate instead of addTypeTemplate to avoid Vue compiler-sfc
   * issue where exported types from globalTypeFiles cannot be resolved.
   * @see https://github.com/nuxt/nuxt/issues/33694
   */
  public registerTypeTemplate(
    filename: `${string}.d.ts`,
    getContents: () => string,
    context: 'nuxt' | 'nitro' | 'both',
  ) {
    const resolvedTemplate = addTemplate({
      filename,
      write: true,
      getContents,
    })

    const forNuxt = context === 'nuxt' || context === 'both'
    const forNitro = context === 'nitro' || context === 'both'

    // Manually register type references (what addTypeTemplate does),
    // but without adding to globalTypeFiles which breaks Vue's compiler-sfc.
    if (forNuxt) {
      this.nuxt.hook('prepare:types', (payload) => {
        payload.references ||= []
        payload.references.push({ path: resolvedTemplate.dst })
      })
    }

    if (forNitro) {
      this.nuxt.hook('nitro:prepare:types', (payload) => {
        payload.references ||= []
        payload.references.push({ path: resolvedTemplate.dst })
      })
    }
  }

  public addPlugin(name: string) {
    addPlugin(this.resolvers.module.resolve('./runtime/plugins/' + name), {
      append: false,
    })
  }

  public addServerHandler(name: string, path: string, method: RouterMethod) {
    addServerHandler({
      // Nuxt runs the nitro2 handler on Nitro v2 and the portable one, which
      // only imports from nuxt/server, on Nitro v3.
      handler: {
        nitro2: this.resolvers.module.resolve('./runtime/server/api/' + name),
        nuxt: this.resolvers.module.resolve(
          './runtime/server/portable/' + name,
        ),
      },
      route: this.options.serverApiPrefix + path,
      method,
    })
  }

  public addComposable(name: ComposableName) {
    const composable = COMPOSABLES[name]
    addImports({
      from: this.resolvers.module.resolve('./runtime/composables/' + name),
      name,
      meta: {
        description: composable.description,
        docsUrl: composable.docsUrl,
      },
    })
  }

  /**
   * Let Nuxt's compiler add a key for the location of each call of the
   * composable, as an additional argument after the last one, when a call
   * passes less than argumentLength arguments.
   */
  public addKeyedComposable(name: ComposableName, argumentLength: number) {
    this.nuxt.options.optimization.keyedComposables.push({
      name,
      source: this.resolvers.module.resolve('./runtime/composables/' + name),
      argumentLength,
    })
  }

  public addServerUtil(name: ServerUtilName) {
    const serverUtil = SERVER_UTILS[name]
    addServerImports([
      {
        from: this.resolvers.module.resolve('./runtime/server/utils/' + name),
        name,
        meta: {
          description: serverUtil.description,
          docsUrl: serverUtil.docsUrl,
        },
      },
    ])
  }
}
