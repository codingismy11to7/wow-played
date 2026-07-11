{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs = { nixpkgs, ... }:
    let
      system = "x86_64-linux"; # v1: Linux-only
      pkgs = nixpkgs.legacyPackages.${system};

      desktopItem = pkgs.makeDesktopItem {
        name = "wow-played";
        desktopName = "WoW Played";
        exec = "wow-played";
        icon = "wow-played";
        comment = "WoW /played time dashboard";
        categories = [ "Utility" ];
      };

      wow-played = pkgs.buildNpmPackage {
        pname = "wow-played";
        version = (builtins.fromJSON (builtins.readFile ./package.json)).version;
        src = ./.;
        # Update with: nix run nixpkgs#prefetch-npm-deps -- package-lock.json
        npmDepsHash = "sha256-3bP1kJC4TkFeLKGVBFup3ZZG8BrEgWOTl2j2aF+Je+Q=";

        nativeBuildInputs = [ pkgs.python3 pkgs.pkg-config pkgs.makeWrapper ];

        # Use nixpkgs' electron; don't let the npm package fetch its own binary.
        ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
        makeCacheWritable = true; # node-gyp (better-sqlite3) writes into the cache during compilation

        npmBuildScript = "build";

        installPhase = ''
          runHook preInstall

          mkdir -p $out/share/wow-played
          cp -r dist/* $out/share/wow-played/
          npm prune --omit=dev
          cp -r node_modules $out/share/wow-played/node_modules

          mkdir -p $out/share/icons/hicolor/256x256/apps
          cp dist/icon.png $out/share/icons/hicolor/256x256/apps/wow-played.png

          mkdir -p $out/share/applications
          cp ${desktopItem}/share/applications/* $out/share/applications/

          makeWrapper ${pkgs.electron}/bin/electron $out/bin/wow-played \
            --add-flags $out/share/wow-played/electron-main.cjs \
            --set WOWPLAYED_NODE ${pkgs.nodejs}/bin/node

          runHook postInstall
        '';

        meta = {
          description = "WoW Played desktop app";
          platforms = [ system ];
          mainProgram = "wow-played";
        };
      };
    in {
      packages.${system}.default = wow-played;

      apps.${system}.default = {
        type = "app";
        program = "${wow-played}/bin/wow-played";
      };

      devShells.${system}.default = pkgs.mkShell {
        buildInputs = with pkgs; [
          nodejs
          nodePackages.typescript
          python3
          gnumake
          gcc
          pkg-config
          electron
        ];
        # For `npm run electron:dev`: the prebuilt npm electron binary can't load
        # its libs on NixOS. nixpkgs' electron (above) is on PATH, and this makes
        # the npm `electron` shim (if the package is installed) use it too.
        ELECTRON_OVERRIDE_DIST_PATH = "${pkgs.electron}/bin";
      };
    };
}
