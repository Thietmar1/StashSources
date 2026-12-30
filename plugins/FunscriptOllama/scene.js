(() => {
  "use strict";
  const { React, patch, libraries: { Apollo } } = window.PluginApi;
  const h = React.createElement;
  const processScene = Apollo.gql`
    mutation FunscriptOllamaScene($args: Map!, $description: String!) {
      runPluginTask(plugin_id: "FunscriptOllama", args_map: $args, description: $description)
    }
  `;

  function SceneAction({ id }) {
    const [enqueue, { loading, data, error }] = Apollo.useMutation(processScene, {
      onError: () => {}, // Display the mutation error inline.
    });
    const job = data?.runPluginTask;
    function start() {
      if (loading || !window.confirm(
        `Nur Szene #${id} mit Funscript Ollama verarbeiten?\n` +
        "Es gelten die Einstellungen für KI-Anbieter und Überschreiben."
      )) return;
      enqueue({ variables: {
        args: { mode: "process_scene", scene_id: id },
        description: `Funscript Ollama · Szene #${id}`,
      } });
    }
    return h("div", { className: "mb-2" },
      h("button", { type: "button", className: "btn btn-secondary btn-sm", disabled: loading, onClick: start },
        loading ? "Wird eingereiht …" : "Funscript erstellen"),
      h("button", { type: "button", className: "btn btn-secondary btn-sm ml-2",
        onClick: () => window.FunscriptOllamaEditor.open(id) }, "Funscript Editor"),
      h("small", { className: "ml-2", role: "status" },
        error ? `Start fehlgeschlagen: ${error.message}` :
          job ? `Auftrag #${job} eingereiht. Fortschritt unter Aufgaben.` : null));
  }

  patch.before("ScenePage.TabContent", (props) => {
    const id = props.scene?.id;
    if (!/^[1-9][0-9]*$/.test(id)) return [props];
    const children = React.Children.map(props.children, (pane) => {
      if (pane?.props?.eventKey !== "scene-details-panel") return pane;
      return React.cloneElement(pane, {}, h(SceneAction, { id, key: id }), pane.props.children);
    });
    return [{ ...props, children }];
  });
})();
